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

// Straddle event listeners
socket.on('straddleData', (data) => {
    updateStraddleDisplay(data);
});

socket.on('straddleExpiries', (expiries) => {
    updateExpiryDropdown(expiries);
});

socket.on('straddleStatus', (status) => {
    updateStraddleStatus(status);
    
    // If expiry changed, clear the chart data but don't destroy chart
    if (status.status === 'expiry_changed') {
        if (window.straddleChart) {
            console.log('Clearing chart data for expiry change');
            window.straddleChart.data.datasets[0].data = [];
            window.straddleChart.update();
        }
        // Reset day low and current values
        document.getElementById('dayLowValue').textContent = '--';
        document.getElementById('currentValue').textContent = '--';
        document.getElementById('percentIncrease').textContent = '--';
        
        // Update dropdown to show selected expiry
        if (status.currentExpiry) {
            const dropdown = document.getElementById('straddleExpirySelect');
            if (dropdown) {
                dropdown.value = status.currentExpiry;
            }
        }
    }
});

socket.on('straddleError', (error) => {
    document.getElementById('straddleMessage').innerHTML = 
        `<div class="error">Error: ${error}</div>`;
});

socket.on('niftyPremiumAlerts', (alerts) => {
    updateStraddleAlerts(alerts);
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

    // Convert server data format
    const callOptions = [];
    const putOptions = [];
    
    Object.entries(data.options).forEach(([key, option]) => {
        if (option.type === 'CE') {
            callOptions.push(option);
        } else if (option.type === 'PE') {
            putOptions.push(option);
        }
    });

    // Sort by strike
    callOptions.sort((a, b) => a.strike - b.strike);
    putOptions.sort((a, b) => a.strike - b.strike);

    // Use requestAnimationFrame for smooth updates
    requestAnimationFrame(() => {
        updateTableData(callTableBody, callOptions, data.atmStrike);
        updateTableData(putTableBody, putOptions, data.atmStrike);
    });

    loadingSection.classList.add('hidden');
}

// Update table data without DOM manipulation
function updateTableData(tableBody, options, atmStrike) {
    // Ensure table has enough rows
    const neededRows = options.length;
    const currentRows = tableBody.children.length;
    
    // Add rows if needed
    for (let i = currentRows; i < neededRows; i++) {
        const row = document.createElement('tr');
        for (let j = 0; j < 8; j++) {
            row.appendChild(document.createElement('td'));
        }
        tableBody.appendChild(row);
    }
    
    // Hide extra rows instead of removing them
    for (let i = 0; i < tableBody.children.length; i++) {
        const row = tableBody.children[i];
        if (i < neededRows) {
            row.style.display = '';
            updateRowData(row, options[i], atmStrike);
        } else {
            row.style.display = 'none';
        }
    }
}

// Update row data only
function updateRowData(row, option, atmStrike) {
    // Set strike class
    let strikeClass = '';
    if (option.strike === atmStrike) {
        strikeClass = 'strike-atm';
    } else if (option.strikeType === 'ITM') {
        strikeClass = 'strike-itm';
    } else {
        strikeClass = 'strike-otm';
    }
    
    if (row.className !== strikeClass) {
        row.className = strikeClass;
    }
    
    // Update cell content
    const cells = row.children;
    cells[0].textContent = option.strike;
    cells[1].textContent = option.ltp ? option.ltp.toFixed(2) : '--';
    cells[2].textContent = option.oi ? option.oi.toLocaleString() : '--';
    cells[3].textContent = option.volume ? option.volume.toLocaleString() : '--';
    
    // Update OI changes
    const intervals = ['5m', '10m', '15m', '30m'];
    intervals.forEach((interval, index) => {
        const cell = cells[4 + index];
        const change = option.oiChanges && option.oiChanges[interval];
        
        if (change && change.percent !== undefined) {
            const percent = parseFloat(change.percent);
            cell.textContent = `${change.percent}%`;
            
            // Reset and apply classes
            cell.className = '';
            if (percent > 0) {
                cell.className = 'oi-change-positive';
            } else if (percent < 0) {
                cell.className = 'oi-change-negative';
            }
            
            if (Math.abs(percent) > 10) {
                cell.classList.add('oi-change-high');
            }
        } else {
            cell.textContent = '--';
            cell.className = '';
        }
    });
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

// ============ STRADDLE FUNCTIONS ============

function updateStraddleDisplay(data) {
    console.log('updateStraddleDisplay called with:', data);
    
    if (data.nifty && data.nifty.length > 0) {
        // Update status bar
        const lowestPremiumData = data.nifty.find(item => item.isLowestPremium);
        if (lowestPremiumData) {
            document.getElementById('straddleNiftySpot').textContent = '--'; // Will be updated by main OI tracker
            document.getElementById('lowestPremiumStrike').textContent = lowestPremiumData.strike;
            document.getElementById('lowestPremium').textContent = lowestPremiumData.straddle_premium.toFixed(2);
            console.log('Updated status bar with lowest premium:', lowestPremiumData);
        }
        
        document.getElementById('currentExpiry').textContent = data.currentExpiry || '--';
        document.getElementById('straddleConnectionStatus').textContent = 'Connected';
        document.getElementById('straddleConnectionStatus').style.color = '#4CAF50';
        
        // Update expiry dropdown
        if (data.currentExpiry) {
            const dropdown = document.getElementById('straddleExpirySelect');
            if (dropdown) {
                dropdown.value = data.currentExpiry;
            }
        }
        
        // Update straddle table
        updateStraddleTable(data.nifty);
        
        // Update chart
        if (data.priceData) {
            console.log('Calling updateStraddleChart with priceData:', data.priceData);
            updateStraddleChart(data.priceData);
            
            // Update day low and current value display
            if (data.priceData.length > 0) {
                const dayLow = Math.min(...data.priceData.map(point => point.price));
                const currentValue = data.priceData[data.priceData.length - 1].price;
                const percentIncrease = ((currentValue - dayLow) / dayLow * 100);
                
                document.getElementById('dayLowValue').textContent = dayLow.toFixed(2);
                document.getElementById('currentValue').textContent = currentValue.toFixed(2);
                
                const percentElement = document.getElementById('percentIncrease');
                percentElement.textContent = `${percentIncrease.toFixed(2)}%`;
                
                // Color code the percentage based on thresholds
                if (percentIncrease >= 20) {
                    percentElement.style.color = '#d32f2f'; // Red for 20%+
                } else if (percentIncrease >= 10) {
                    percentElement.style.color = '#f57c00'; // Orange for 10%+
                } else if (percentIncrease >= 5) {
                    percentElement.style.color = '#fbc02d'; // Yellow for 5%+
                } else {
                    percentElement.style.color = '#388e3c'; // Green for <5%
                }
            }
        } else {
            console.log('No priceData in straddle update');
        }
    } else {
        console.log('No nifty data in straddle update');
    }
}

function updateExpiryDropdown(expiries) {
    const select = document.getElementById('straddleExpirySelect');
    select.innerHTML = '<option value="">Select Expiry</option>';
    
    expiries.forEach(expiry => {
        const option = document.createElement('option');
        option.value = expiry;
        option.textContent = expiry;
        select.appendChild(option);
    });
    
    // Select first expiry by default
    if (expiries.length > 0) {
        select.value = expiries[0];
    }
}

function updateStraddleStatus(status) {
    const messageDiv = document.getElementById('straddleMessage');
    let messageClass = 'success';
    
    if (status.status === 'error') {
        messageClass = 'error';
    } else if (status.status === 'expiry_changed') {
        messageClass = 'warning';
    }
    
    messageDiv.innerHTML = `<div class="${messageClass}">${status.message}</div>`;
}

function updateStraddleTable(data) {
    console.log('updateStraddleTable called with data:', data);
    
    const tbody = document.getElementById('straddleTableBody');
    tbody.innerHTML = '';
    
    // Find the lowest premium strike
    const lowestPremiumItem = data.find(item => item.isLowestPremium);
    if (!lowestPremiumItem) {
        console.log('No lowest premium item found');
        return;
    }
    
    const lowestStrike = lowestPremiumItem.strike;
    console.log('Lowest premium strike:', lowestStrike);
    
    // Sort all data by strike price first
    const sortedData = [...data].sort((a, b) => a.strike - b.strike);
    
    // Find index of lowest premium strike
    const lowestIndex = sortedData.findIndex(item => item.strike === lowestStrike);
    
    // Get 3 strikes above and 3 below (plus the lowest strike itself)
    const startIndex = Math.max(0, lowestIndex - 3);
    const endIndex = Math.min(sortedData.length - 1, lowestIndex + 3);
    
    const filteredData = sortedData.slice(startIndex, endIndex + 1);
    
    console.log(`Filtered data: ${filteredData.length} strikes around ${lowestStrike}`);
    
    filteredData.forEach(item => {
        const row = document.createElement('tr');
        if (item.isLowestPremium) {
            row.style.backgroundColor = '#e8f5e8';
            row.style.border = '2px solid #4CAF50';
            row.style.fontWeight = 'bold';
            row.style.color = '#2e7d32';
            console.log('Highlighted lowest premium row:', item.strike);
        }
        
        row.innerHTML = `
            <td>${item.strike}</td>
            <td style="font-weight: bold;">${item.straddle_premium.toFixed(2)}</td>
        `;
        tbody.appendChild(row);
    });
    
    console.log('Table updated with', filteredData.length, 'rows');
}

function updateStraddleAlerts(alerts) {
    const alertsList = document.getElementById('straddleAlertsList');
    
    alerts.forEach(alert => {
        const alertDiv = document.createElement('div');
        alertDiv.classList.add('alert-item', 'spike');
        alertDiv.innerHTML = `
            <strong>${alert.message}</strong><br>
            Strike: ${alert.strike} | Current: ${alert.details.current} | 
            Day Low: ${alert.details.dayLow} | Increase: +${alert.percentageIncrease.toFixed(2)}%<br>
            <small>${new Date(alert.timestamp).toLocaleTimeString()}</small>
        `;
        
        // Add to top of alerts list
        alertsList.insertBefore(alertDiv, alertsList.firstChild);
        
        // Keep only last 10 alerts
        while (alertsList.children.length > 10) {
            alertsList.removeChild(alertsList.lastChild);
        }
    });
}

function updateStraddleChart(data) {
    console.log('updateStraddleChart called with data:', data);
    
    // Check if chart exists, if not, reinitialize it
    if (!window.straddleChart) {
        console.log('Chart not found, reinitializing...');
        initStraddleChart();
    }
    
    if (window.straddleChart) {
        if (data && data.length > 0) {
            const chartData = data.map(point => ({
                x: new Date(point.time),
                y: point.price
            }));
            console.log('Updating chart with', chartData.length, 'points');
            window.straddleChart.data.datasets[0].data = chartData;
            window.straddleChart.update('none');
        } else {
            console.log('No data to plot, clearing chart');
            window.straddleChart.data.datasets[0].data = [];
            window.straddleChart.update('none');
        }
    } else {
        console.log('Chart still not available after reinit attempt');
    }
}
