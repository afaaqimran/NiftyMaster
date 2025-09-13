// Socket.IO connection
const socket = io();

// Global variables
let isLoggedIn = false;
let currentConfig = {};

// DOM elements
const loginSection = document.getElementById('loginSection');
const configSection = document.getElementById('configSection');
const oiSection = document.getElementById('oiSection');
const loadingSection = document.getElementById('loadingSection');

// Status elements
const connectionStatus = document.getElementById('connectionStatus');
const niftyPrice = document.getElementById('niftyPrice');
const atmStrike = document.getElementById('atmStrike');
const lastUpdate = document.getElementById('lastUpdate');

// Table elements
const callTableBody = document.getElementById('callTableBody');
const putTableBody = document.getElementById('putTableBody');

// Message elements
const loginMessage = document.getElementById('loginMessage');
const configMessage = document.getElementById('configMessage');

// Socket event listeners
socket.on('connect', () => {
    connectionStatus.textContent = 'Connected';
    connectionStatus.style.color = '#4CAF50';
});

socket.on('disconnect', () => {
    connectionStatus.textContent = 'Disconnected';
    connectionStatus.style.color = '#f44336';
});

socket.on('oiUpdate', (data) => {
    updateOIDisplay(data);
});

// Login function
async function login() {
    const userId = document.getElementById('userId').value;
    const password = document.getElementById('password').value;
    const twoFA = document.getElementById('twoFA').value;
    const vendorCode = document.getElementById('vendorCode').value;
    const apiSecret = document.getElementById('apiSecret').value;
    const imei = document.getElementById('imei').value;

    if (!userId || !password || !twoFA || !vendorCode || !apiSecret || !imei) {
        showMessage(loginMessage, 'Please fill in all fields', 'error');
        return;
    }

    try {
        showMessage(loginMessage, 'Logging in...', 'loading');
        
        const response = await fetch('/api/login', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                userId,
                password,
                twoFA,
                vendorCode,
                apiSecret,
                imei
            })
        });

        const result = await response.json();

        if (result.success) {
            isLoggedIn = true;
            showMessage(loginMessage, 'Login successful! Starting OI tracking...', 'success');
            
            // Hide login section and show config/OI sections
            setTimeout(() => {
                loginSection.style.display = 'none';
                configSection.style.display = 'block';
                oiSection.style.display = 'block';
                loadConfig();
            }, 2000);
        } else {
            showMessage(loginMessage, `Login failed: ${result.error}`, 'error');
        }
    } catch (error) {
        showMessage(loginMessage, `Login error: ${error.message}`, 'error');
    }
}

// Load current configuration
async function loadConfig() {
    try {
        const response = await fetch('/api/config');
        const result = await response.json();
        
        if (result.success) {
            currentConfig = result.config;
            
            // Update form fields
            document.getElementById('underlyingSymbol').value = currentConfig.underlyingSymbol;
            document.getElementById('strikeDifference').value = currentConfig.strikeDifference;
            document.getElementById('optionsCount').value = currentConfig.optionsCount;
            document.getElementById('refreshInterval').value = currentConfig.refreshInterval;
        }
    } catch (error) {
        console.error('Error loading config:', error);
    }
}

// Update configuration
async function updateConfig() {
    const underlyingSymbol = document.getElementById('underlyingSymbol').value;
    const strikeDifference = document.getElementById('strikeDifference').value;
    const optionsCount = document.getElementById('optionsCount').value;
    const refreshInterval = document.getElementById('refreshInterval').value;

    try {
        showMessage(configMessage, 'Updating configuration...', 'loading');
        
        const response = await fetch('/api/config', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                underlyingSymbol,
                strikeDifference,
                optionsCount,
                refreshInterval
            })
        });

        const result = await response.json();

        if (result.success) {
            showMessage(configMessage, 'Configuration updated successfully!', 'success');
            currentConfig = {
                underlyingSymbol,
                strikeDifference: parseInt(strikeDifference),
                optionsCount: parseInt(optionsCount),
                refreshInterval: parseInt(refreshInterval)
            };
        } else {
            showMessage(configMessage, `Update failed: ${result.error}`, 'error');
        }
    } catch (error) {
        showMessage(configMessage, `Update error: ${error.message}`, 'error');
    }
}

// Update OI display
function updateOIDisplay(data) {
    if (!data || !data.options) {
        return;
    }

    // Update status bar
    niftyPrice.textContent = data.niftyPrice ? data.niftyPrice.toFixed(2) : '--';
    atmStrike.textContent = data.atmStrike || '--';
    lastUpdate.textContent = new Date(data.timestamp).toLocaleTimeString();

    // Clear existing table data
    callTableBody.innerHTML = '';
    putTableBody.innerHTML = '';

    // Group options by strike and type
    const optionsByStrike = {};
    
    Object.values(data.options).forEach(option => {
        if (!optionsByStrike[option.strike]) {
            optionsByStrike[option.strike] = {};
        }
        optionsByStrike[option.strike][option.type] = option;
    });

    // Sort strikes
    const strikes = Object.keys(optionsByStrike).map(Number).sort((a, b) => a - b);

    // Populate tables
    strikes.forEach(strike => {
        const options = optionsByStrike[strike];
        
        // Add CE row
        if (options.CE) {
            const row = createOptionRow(options.CE, data.atmStrike);
            callTableBody.appendChild(row);
        }
        
        // Add PE row
        if (options.PE) {
            const row = createOptionRow(options.PE, data.atmStrike);
            putTableBody.appendChild(row);
        }
    });

    // Hide loading section
    loadingSection.classList.add('hidden');
}

// Create option row
function createOptionRow(option, atmStrike) {
    const row = document.createElement('tr');
    
    // Determine strike class
    let strikeClass = '';
    if (option.strike === atmStrike) {
        strikeClass = 'strike-atm';
    } else if (option.strikeType === 'ITM') {
        strikeClass = 'strike-itm';
    } else {
        strikeClass = 'strike-otm';
    }
    
    row.className = strikeClass;
    
    // Strike
    const strikeCell = document.createElement('td');
    strikeCell.textContent = option.strike;
    row.appendChild(strikeCell);
    
    // LTP
    const ltpCell = document.createElement('td');
    ltpCell.textContent = option.ltp.toFixed(2);
    row.appendChild(ltpCell);
    
    // OI
    const oiCell = document.createElement('td');
    oiCell.textContent = option.oi.toLocaleString();
    row.appendChild(oiCell);
    
    // Volume
    const volumeCell = document.createElement('td');
    volumeCell.textContent = option.volume.toLocaleString();
    row.appendChild(volumeCell);
    
    // OI Changes
    ['5m', '10m', '15m', '30m'].forEach(interval => {
        const changeCell = document.createElement('td');
        const change = option.oiChanges[interval];
        
        if (change) {
            const percent = parseFloat(change.percent);
            changeCell.textContent = `${change.percent}%`;
            
            // Apply styling based on change
            if (percent > 0) {
                changeCell.className = 'oi-change-positive';
            } else if (percent < 0) {
                changeCell.className = 'oi-change-negative';
            }
            
            // Highlight significant changes
            if (Math.abs(percent) > 10) {
                changeCell.classList.add('oi-change-high');
            }
        } else {
            changeCell.textContent = '--';
        }
        
        row.appendChild(changeCell);
    });
    
    return row;
}

// Show message helper
function showMessage(element, message, type) {
    element.innerHTML = `<div class="${type}">${message}</div>`;
    
    if (type === 'success') {
        setTimeout(() => {
            element.innerHTML = '';
        }, 3000);
    }
}

// Initialize page
document.addEventListener('DOMContentLoaded', () => {
    // Show loading initially
    loadingSection.classList.remove('hidden');
    
    // Auto-focus on first input
    document.getElementById('userId').focus();
    
    // Add enter key listeners for login form
    const loginInputs = ['userId', 'password', 'twoFA', 'vendorCode', 'apiSecret', 'imei'];
    loginInputs.forEach(id => {
        document.getElementById(id).addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                login();
            }
        });
    });
    
    // Add enter key listeners for config form
    const configInputs = ['underlyingSymbol', 'strikeDifference', 'optionsCount', 'refreshInterval'];
    configInputs.forEach(id => {
        document.getElementById(id).addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                updateConfig();
            }
        });
    });
});
