const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
const ShoonyaAPI = require('./shoonya-api');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

// Global variables
let shoonyaClient = null;
let isLoggedIn = false;
let oiData = {};
let historicalOIData = {};
let subscriptions = new Set();

// Straddle tracking variables
let straddleData = { nifty: [] };
let optionTokens = { nifty: {} };
let priceData = { nifty: [] };
let atmStrikes = { nifty: null };
let isProcessingStraddle = false; // Add processing lock
// Dynamic expiry calculation for NIFTY (Tuesdays)
function getNextTuesdayExpiries(count = 8) {
    const expiries = [];
    const today = new Date();
    
    // Find next Tuesday
    let nextTuesday = new Date(today);
    const daysUntilTuesday = (2 - today.getDay() + 7) % 7; // Tuesday is day 2
    
    if (daysUntilTuesday === 0 && today.getHours() >= 15) {
        // If it's Tuesday after 3 PM, get next Tuesday
        nextTuesday.setDate(today.getDate() + 7);
    } else {
        nextTuesday.setDate(today.getDate() + daysUntilTuesday);
    }
    
    // Generate next few Tuesdays
    for (let i = 0; i < count; i++) {
        const expiryDate = new Date(nextTuesday);
        expiryDate.setDate(nextTuesday.getDate() + (i * 7));
        
        const day = expiryDate.getDate().toString().padStart(2, '0');
        const month = (expiryDate.getMonth() + 1).toString().padStart(2, '0');
        const year = expiryDate.getFullYear().toString().slice(-2);
        
        expiries.push(`${day}-${month}-${year}`);
    }
    
    return expiries;
}

// Current expiry tracking (dynamic)
let availableExpiries = getNextTuesdayExpiries();
let currentExpiry = availableExpiries[0]; // Default to nearest expiry

console.log('📅 Dynamic NIFTY expiries calculated:', availableExpiries);
console.log('📅 Current expiry set to:', currentExpiry);

// Refresh expiries daily at 4 PM
function refreshExpiries() {
    const newExpiries = getNextTuesdayExpiries();
    const oldCurrentExpiry = currentExpiry;
    
    // Update available expiries
    availableExpiries = newExpiries;
    
    // Update current expiry if the old one is no longer valid
    if (!availableExpiries.includes(currentExpiry)) {
        currentExpiry = availableExpiries[0];
        console.log(`📅 Current expiry updated from ${oldCurrentExpiry} to ${currentExpiry}`);
        
        // Notify all connected clients about expiry change
        io.emit('straddleExpiries', availableExpiries);
        io.emit('straddleStatus', { 
            status: 'expiry_updated', 
            currentExpiry: currentExpiry,
            message: `Expiries refreshed. Current expiry: ${currentExpiry}` 
        });
    }
    
    console.log('📅 Expiries refreshed:', availableExpiries);
}

// Refresh expiries every day at 4 PM
setInterval(() => {
    const now = new Date();
    if (now.getHours() === 16 && now.getMinutes() === 0) {
        refreshExpiries();
    }
}, 60000); // Check every minute

// NIFTY Premium Spike Alert System
let niftyPremiumTracking = {
    dayLow: null,
    dayHigh: null,
    currentPremium: null,
    currentStrike: null,
    alertsTriggered: {
        '5%': false,
        '10%': false,
        '15%': false,
        '20%': false
    },
    expiryChangeTime: null,
    dataPoints: 0
};

// Alert thresholds for NIFTY premium spikes
const NIFTY_SPIKE_THRESHOLDS = [5, 10, 15, 20];

// Configuration
const CONFIG = {
    UNDERLYING_SYMBOL: 'NIFTY',
    STRIKE_DIFFERENCE: 50,
    OPTIONS_COUNT: 5,
    REFRESH_INTERVAL: 60000, // 1 minute
    OI_CHANGE_INTERVALS: [5, 10, 15, 30], // minutes
    HISTORICAL_DATA_MINUTES: 40
};

// Routes
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Login endpoint
app.post('/api/login', async (req, res) => {
    try {
        const { userId, password, twoFA, vendorCode, apiSecret, imei } = req.body;
        
        console.log('Login request received for user:', userId);
        
        shoonyaClient = new ShoonyaAPI();
        const result = await shoonyaClient.login(userId, password, vendorCode, apiSecret, twoFA);
        
        console.log('Login result:', result);
        
        if (result.success) {
            isLoggedIn = true;
            
            // Start OI tracking
            startOITracking();
            
            res.json({ success: true, message: 'Login successful' });
        } else {
            res.json({ success: false, error: result.message });
        }
    } catch (error) {
        console.error('Login error:', error);
        res.json({ success: false, error: error.message });
    }
});

// Get OI data endpoint
app.get('/api/oi-data', (req, res) => {
    res.json({
        success: true,
        data: oiData,
        timestamp: new Date().toISOString()
    });
});

// Update configuration endpoint
app.post('/api/config', (req, res) => {
    try {
        const { underlyingSymbol, strikeDifference, optionsCount, refreshInterval } = req.body;
        
        if (underlyingSymbol) CONFIG.UNDERLYING_SYMBOL = underlyingSymbol;
        if (strikeDifference) CONFIG.STRIKE_DIFFERENCE = parseInt(strikeDifference);
        if (optionsCount) CONFIG.OPTIONS_COUNT = parseInt(optionsCount);
        if (refreshInterval) CONFIG.REFRESH_INTERVAL = parseInt(refreshInterval) * 1000;
        
        // Restart tracking with new config
        if (isLoggedIn) {
            stopOITracking();
            startOITracking();
        }
        
        res.json({ success: true, message: 'Configuration updated' });
    } catch (error) {
        console.error('Config update error:', error);
        res.json({ success: false, error: error.message });
    }
});

// Get current configuration
app.get('/api/config', (req, res) => {
    res.json({
        success: true,
        config: {
            underlyingSymbol: CONFIG.UNDERLYING_SYMBOL,
            strikeDifference: CONFIG.STRIKE_DIFFERENCE,
            optionsCount: CONFIG.OPTIONS_COUNT,
            refreshInterval: CONFIG.REFRESH_INTERVAL / 1000,
            oiChangeIntervals: CONFIG.OI_CHANGE_INTERVALS
        }
    });
});

// Straddle API endpoints
app.get('/api/straddle/premium-tracking', (req, res) => {
    try {
        if (niftyPremiumTracking.currentPremium !== null) {
            const percentageFromLow = niftyPremiumTracking.dayLow ? 
                ((niftyPremiumTracking.currentPremium - niftyPremiumTracking.dayLow) / niftyPremiumTracking.dayLow) * 100 : 0;
            const percentageFromHigh = niftyPremiumTracking.dayHigh ? 
                ((niftyPremiumTracking.currentPremium - niftyPremiumTracking.dayHigh) / niftyPremiumTracking.dayHigh) * 100 : 0;
            
            const trackingInfo = {
                currentPremium: niftyPremiumTracking.currentPremium,
                currentStrike: niftyPremiumTracking.currentStrike,
                dayLow: niftyPremiumTracking.dayLow,
                dayHigh: niftyPremiumTracking.dayHigh,
                percentageFromLow: percentageFromLow,
                percentageFromHigh: percentageFromHigh,
                alertsTriggered: niftyPremiumTracking.alertsTriggered,
                dataPoints: niftyPremiumTracking.dataPoints,
                nextAlertAt: getNextNiftyAlertThreshold(percentageFromLow)
            };
            
            res.json({
                success: true,
                tracking: trackingInfo,
                alertThresholds: NIFTY_SPIKE_THRESHOLDS,
                message: 'NIFTY premium tracking active'
            });
        } else {
            res.json({
                success: false,
                message: 'No NIFTY premium tracking data available yet',
                alertThresholds: NIFTY_SPIKE_THRESHOLDS
            });
        }
    } catch (error) {
        console.error('Error getting premium tracking:', error);
        res.json({ success: false, message: 'Error getting premium tracking data' });
    }
});

// Get next alert threshold for NIFTY
function getNextNiftyAlertThreshold(currentPercentage) {
    for (const threshold of NIFTY_SPIKE_THRESHOLDS) {
        if (currentPercentage < threshold && !niftyPremiumTracking.alertsTriggered[`${threshold}%`]) {
            return threshold;
        }
    }
    return null;
}

// Socket.IO connection handling
io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);
    
    // Send current OI data to new client
    if (Object.keys(oiData).length > 0) {
        socket.emit('oiUpdate', oiData);
    }
    
    // Send current straddle data to new client
    if (straddleData.nifty && straddleData.nifty.length > 0) {
        socket.emit('straddleData', {
            nifty: straddleData.nifty,
            priceData: priceData.nifty,
            lowestPremiumStrike: atmStrikes.nifty,
            currentExpiry: currentExpiry
        });
    }
    
    // Straddle tracking events
    socket.on('startStraddleTracking', async () => {
        console.log('Starting straddle tracking for client:', socket.id);
        
        if (!isLoggedIn) {
            socket.emit('straddleError', 'Not logged in');
            return;
        }
        
        // Send available expiries (hardcoded like ShoonyaStraddle)
        socket.emit('straddleExpiries', availableExpiries);
        socket.emit('straddleStatus', { 
            status: 'ready', 
            currentExpiry: currentExpiry,
            message: 'Straddle tracking initialized' 
        });
        
        // Start straddle data subscription
        await subscribeToStraddleData();
        
        // Start processing straddle data every 7 seconds
        const straddleInterval = setInterval(async () => {
            if (isLoggedIn) {
                await processStraddleData();
            } else {
                clearInterval(straddleInterval);
            }
        }, 7000);
    });
    
    socket.on('changeStraddleExpiry', async (data) => {
        console.log('Changing straddle expiry to:', data.expiryDate);
        
        // Immediately suppress alerts during expiry change
        niftyPremiumTracking.expiryChangeTime = Date.now();
        niftyPremiumTracking.dayLow = null;
        niftyPremiumTracking.dayHigh = null;
        niftyPremiumTracking.currentPremium = null;
        console.log('🔇 Alerts completely disabled for expiry change');
        
        currentExpiry = data.expiryDate;
        
        // Clear existing data
        straddleData.nifty = [];
        optionTokens.nifty = {};
        
        // Clear chart data for fresh start
        priceData.nifty = [];
        
        // Reset premium tracking for new expiry to prevent false alerts
        console.log('🔄 Resetting premium tracking for new expiry to prevent false alerts');
        niftyPremiumTracking = {
            dayLow: null,
            dayHigh: null,
            currentPremium: null,
            currentStrike: null,
            dataPoints: 0,
            alertsTriggered: {
                '5%': false,
                '10%': false,
                '15%': false,
                '20%': false
            },
            expiryChangeTime: Date.now() // Keep the suppression time
        };
        
        try {
            await subscribeToStraddleData();
            
            // Immediately process data for the new expiry
            setTimeout(async () => {
                await processStraddleData();
            }, 1000);
            
            socket.emit('straddleStatus', { 
                status: 'expiry_changed', 
                currentExpiry: currentExpiry,
                message: `Expiry changed to ${currentExpiry}. Alerts suppressed for 30 seconds.` 
            });
        } catch (error) {
            console.error('Error changing expiry:', error);
            socket.emit('straddleError', 'Failed to change expiry');
        }
    });
    
    socket.on('resetStraddleAlerts', () => {
        // Reset all NIFTY alerts
        niftyPremiumTracking.alertsTriggered = {
            '5%': false,
            '10%': false,
            '15%': false,
            '20%': false
        };
        
        // Also clear expiry change suppression
        niftyPremiumTracking.expiryChangeTime = null;
        
        console.log('🔄 NIFTY premium alerts manually reset and suppression cleared');
        
        socket.emit('straddleStatus', { 
            status: 'alerts_reset',
            message: 'NIFTY premium alerts reset successfully and suppression cleared' 
        });
    });
    
    socket.on('clearAlertSuppression', () => {
        niftyPremiumTracking.expiryChangeTime = null;
        console.log('🔊 Alert suppression manually cleared');
        
        socket.emit('straddleStatus', { 
            status: 'suppression_cleared',
            message: 'Alert suppression cleared - alerts re-enabled' 
        });
    });
    
    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
    });
});

// OI Tracking Functions
async function startOITracking() {
    if (!shoonyaClient || !isLoggedIn) {
        console.log('Not logged in, cannot start OI tracking');
        return;
    }
    
    console.log('Starting OI tracking...');
    
    // Initial data fetch
    await fetchOIData();
    
    // Set up periodic updates
    setInterval(async () => {
        await fetchOIData();
    }, CONFIG.REFRESH_INTERVAL);
}

function stopOITracking() {
    // Unsubscribe from all live data
    subscriptions.forEach(token => {
        if (shoonyaClient) {
            shoonyaClient.unsubscribe('NFO', token);
        }
    });
    subscriptions.clear();
}

async function fetchOIData() {
    try {
        console.log('Fetching OI data...');
        
        // Get current NIFTY price to determine ATM strike
        const niftyQuote = await shoonyaClient.getQuote('NSE', '26000'); // NIFTY token
        if (!niftyQuote) {
            console.error('Failed to get NIFTY quote');
            return;
        }
        
        const niftyPrice = parseFloat(niftyQuote.lp);
        const atmStrike = Math.round(niftyPrice / CONFIG.STRIKE_DIFFERENCE) * CONFIG.STRIKE_DIFFERENCE;
        
        console.log(`NIFTY Price: ${niftyPrice}, ATM Strike: ${atmStrike}`);
        
        // Get option chain data
        const optionChain = await getOptionChainData(atmStrike);
        
        if (optionChain) {
            // Calculate OI changes
            const oiAnalysis = calculateOIChanges(optionChain, atmStrike);
            
            // Update global data
            oiData = {
                timestamp: new Date().toISOString(),
                niftyPrice: niftyPrice,
                atmStrike: atmStrike,
                options: oiAnalysis
            };
            
            // Broadcast to all connected clients
            io.emit('oiUpdate', oiData);
            
            console.log('OI data updated and broadcasted');
        }
        
    } catch (error) {
        console.error('Error fetching OI data:', error);
    }
}

async function getOptionChainData(atmStrike) {
    try {
        const options = [];
        
        // Get strikes around ATM
        for (let i = -CONFIG.OPTIONS_COUNT; i <= CONFIG.OPTIONS_COUNT; i++) {
            const strike = atmStrike + (i * CONFIG.STRIKE_DIFFERENCE);
            
            // Search for CE and PE options
            const ceSearch = await shoonyaClient.searchInstruments('NFO', `NIFTY ${strike} CE`);
            const peSearch = await shoonyaClient.searchInstruments('NFO', `NIFTY ${strike} PE`);
            
            if (ceSearch && ceSearch.stat === 'Ok' && ceSearch.values && ceSearch.values.length > 0) {
                const ceOption = ceSearch.values[0];
                const ceQuote = await shoonyaClient.getQuote('NFO', ceOption.token);
                
                if (ceQuote) {
                    options.push({
                        strike: strike,
                        type: 'CE',
                        symbol: ceOption.tsym,
                        token: ceOption.token,
                        ltp: parseFloat(ceQuote.lp || 0),
                        oi: parseInt(ceQuote.oi || 0),
                        volume: parseInt(ceQuote.v || 0)
                    });
                }
            }
            
            if (peSearch && peSearch.stat === 'Ok' && peSearch.values && peSearch.values.length > 0) {
                const peOption = peSearch.values[0];
                const peQuote = await shoonyaClient.getQuote('NFO', peOption.token);
                
                if (peQuote) {
                    options.push({
                        strike: strike,
                        type: 'PE',
                        symbol: peOption.tsym,
                        token: peOption.token,
                        ltp: parseFloat(peQuote.lp || 0),
                        oi: parseInt(peQuote.oi || 0),
                        volume: parseInt(peQuote.v || 0)
                    });
                }
            }
        }
        
        return options;
        
    } catch (error) {
        console.error('Error getting option chain data:', error);
        return null;
    }
}

function calculateOIChanges(currentOptions, atmStrike) {
    const analysis = {};
    
    currentOptions.forEach(option => {
        const key = `${option.strike}_${option.type}`;
        
        // Store current OI
        if (!historicalOIData[key]) {
            historicalOIData[key] = [];
        }
        
        const timestamp = new Date();
        historicalOIData[key].push({
            timestamp: timestamp,
            oi: option.oi,
            ltp: option.ltp,
            volume: option.volume
        });
        
        // Keep only last 2 hours of data
        const cutoffTime = new Date(timestamp.getTime() - (2 * 60 * 60 * 1000));
        historicalOIData[key] = historicalOIData[key].filter(data => data.timestamp > cutoffTime);
        
        // Calculate OI changes for different intervals
        const oiChanges = {};
        CONFIG.OI_CHANGE_INTERVALS.forEach(interval => {
            const pastTime = new Date(timestamp.getTime() - (interval * 60 * 1000));
            const pastData = findClosestOIData(historicalOIData[key], pastTime);
            
            if (pastData) {
                const change = option.oi - pastData.oi;
                const changePercent = pastData.oi > 0 ? ((change / pastData.oi) * 100) : 0;
                
                oiChanges[`${interval}m`] = {
                    absolute: change,
                    percent: changePercent.toFixed(2)
                };
            } else {
                oiChanges[`${interval}m`] = {
                    absolute: 0,
                    percent: '0.00'
                };
            }
        });
        
        // Determine if strike is ITM, ATM, or OTM
        let strikeType = 'OTM';
        if (option.strike === atmStrike) {
            strikeType = 'ATM';
        } else if (
            (option.type === 'CE' && option.strike < atmStrike) ||
            (option.type === 'PE' && option.strike > atmStrike)
        ) {
            strikeType = 'ITM';
        }
        
        analysis[key] = {
            ...option,
            strikeType: strikeType,
            oiChanges: oiChanges
        };
    });
    
    return analysis;
}

function findClosestOIData(historicalData, targetTime) {
    if (!historicalData || historicalData.length === 0) return null;
    
    let closest = null;
    let minDiff = Infinity;
    
    for (const data of historicalData) {
        const diff = Math.abs(data.timestamp.getTime() - targetTime.getTime());
        if (diff < minDiff) {
            minDiff = diff;
            closest = data;
        }
    }
    
    return closest;
}

// ============ STRADDLE TRACKING FUNCTIONS ============

// Update NIFTY premium tracking for spike alerts
function updateNiftyPremiumTracking(premium, strike) {
    niftyPremiumTracking.currentPremium = premium;
    niftyPremiumTracking.currentStrike = strike;
    niftyPremiumTracking.dataPoints++;
    
    // Update day low
    if (niftyPremiumTracking.dayLow === null || premium < niftyPremiumTracking.dayLow) {
        niftyPremiumTracking.dayLow = premium;
        console.log(`📉 NIFTY New Day Low: ₹${premium.toFixed(2)} at ${strike} strike (${niftyPremiumTracking.dataPoints} data points)`);
        
        // Reset alerts when new low is set
        niftyPremiumTracking.alertsTriggered = {
            '5%': false,
            '10%': false,
            '15%': false,
            '20%': false
        };
    }
    
    // Update day high
    if (niftyPremiumTracking.dayHigh === null || premium > niftyPremiumTracking.dayHigh) {
        niftyPremiumTracking.dayHigh = premium;
        console.log(`📈 NIFTY New Day High: ₹${premium.toFixed(2)} at ${strike} strike`);
    }
}

// Check for NIFTY premium spikes and generate alerts
function checkNiftyPremiumSpikes() {
    // Completely disable alerts if expiry change happened recently (30 seconds)
    if (niftyPremiumTracking.expiryChangeTime && (Date.now() - niftyPremiumTracking.expiryChangeTime) < 30000) {
        const timeRemaining = Math.ceil((30000 - (Date.now() - niftyPremiumTracking.expiryChangeTime)) / 1000);
        if (timeRemaining % 10 === 0) { // Log every 10 seconds
            console.log(`🔇 Alerts suppressed for expiry change - ${timeRemaining}s remaining`);
        }
        return []; // Return empty array immediately
    }
    
    // Auto-clear expiry change time after suppression period
    if (niftyPremiumTracking.expiryChangeTime && (Date.now() - niftyPremiumTracking.expiryChangeTime) >= 30000) {
        console.log('🔊 Alert suppression period ended - alerts re-enabled');
        niftyPremiumTracking.expiryChangeTime = null;
    }
    
    if (!niftyPremiumTracking.currentPremium || !niftyPremiumTracking.dayLow) {
        return [];
    }
    
    const alerts = [];
    const percentageIncrease = ((niftyPremiumTracking.currentPremium - niftyPremiumTracking.dayLow) / niftyPremiumTracking.dayLow) * 100;
    
    // Only check if we have enough data points (at least 20 to establish a solid baseline)
    if (niftyPremiumTracking.dataPoints < 20) {
        return [];
    }
    
    // Check each threshold
    NIFTY_SPIKE_THRESHOLDS.forEach(threshold => {
        const alertKey = `${threshold}%`;
        
        if (percentageIncrease >= threshold && !niftyPremiumTracking.alertsTriggered[alertKey]) {
            niftyPremiumTracking.alertsTriggered[alertKey] = true;
            
            const alert = {
                type: 'NIFTY_PREMIUM_SPIKE',
                threshold: threshold,
                strike: niftyPremiumTracking.currentStrike,
                currentPremium: niftyPremiumTracking.currentPremium,
                dayLow: niftyPremiumTracking.dayLow,
                dayHigh: niftyPremiumTracking.dayHigh,
                percentageIncrease: percentageIncrease,
                timestamp: new Date(),
                message: `🚨 NIFTY Premium Spike Alert: ${threshold}% increase from day low!`,
                details: {
                    strike: niftyPremiumTracking.currentStrike,
                    current: `₹${niftyPremiumTracking.currentPremium.toFixed(2)}`,
                    dayLow: `₹${niftyPremiumTracking.dayLow.toFixed(2)}`,
                    dayHigh: `₹${niftyPremiumTracking.dayHigh.toFixed(2)}`,
                    increase: `+${percentageIncrease.toFixed(2)}%`
                }
            };
            
            alerts.push(alert);
            console.log(`🚨 NIFTY PREMIUM SPIKE ALERT: ${threshold}% - Strike ${niftyPremiumTracking.currentStrike} - Current: ₹${niftyPremiumTracking.currentPremium.toFixed(2)} - Day Low: ₹${niftyPremiumTracking.dayLow.toFixed(2)} - Increase: +${percentageIncrease.toFixed(2)}%`);
        }
    });
    
    return alerts;
}

// Find option tokens with expiry (copied from ShoonyaStraddle)
async function findOptionTokensWithExpiry(index, atmStrike, strikes, targetExpiry) {
    try {
        console.log(`Finding ${index} options for strikes:`, strikes);
        if (targetExpiry) {
            console.log(`Target expiry: ${targetExpiry}`);
        }
        
        for (const strike of strikes) {
            try {
                // Use the correct search format: "NIFTY [STRIKE] CE" and "NIFTY [STRIKE] PE"
                console.log(`Searching for ${index} ${strike} options...`);
                
                const ceResults = await shoonyaClient.searchScrip('NFO', `${index} ${strike} CE`);
                const peResults = await shoonyaClient.searchScrip('NFO', `${index} ${strike} PE`);
                
                // Find options for the target expiry or nearest expiry
                let ceOption, peOption;
                
                if (targetExpiry) {
                    // Convert target expiry format (DD-MM-YY) to match option symbol format
                    const [day, month, year] = targetExpiry.split('-');
                    
                    // Create different possible expiry formats that might appear in option symbols
                    const monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 
                                      'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
                    const monthName = monthNames[parseInt(month) - 1];
                    
                    // Possible formats: 23SEP25, 23SEP25, etc.
                    const expiryFormats = [
                        `${day}${monthName}${year}`,  // 23SEP25
                        `${parseInt(day)}${monthName}${year}`,  // 23SEP25
                        `${day}${month}${year}`,  // 230925
                        `${parseInt(day)}${parseInt(month)}${year}`  // 23925
                    ];
                    
                    console.log(`Looking for expiry formats:`, expiryFormats);
                    
                    // Try to find options matching any of these expiry formats
                    for (const expiryFormat of expiryFormats) {
                        ceOption = ceResults?.find(item => 
                            item.tsym?.includes(`C${strike}`) && 
                            item.instname === 'OPTIDX' &&
                            item.tsym?.includes(expiryFormat)
                        );
                        peOption = peResults?.find(item => 
                            item.tsym?.includes(`P${strike}`) && 
                            item.instname === 'OPTIDX' &&
                            item.tsym?.includes(expiryFormat)
                        );
                        
                        if (ceOption && peOption) {
                            console.log(`Found options with expiry format: ${expiryFormat}`);
                            break;
                        }
                    }
                }
                
                // Fallback to nearest expiry if target expiry not found
                if (!ceOption || !peOption) {
                    console.log(`Target expiry not found, using nearest expiry for strike ${strike}`);
                    ceOption = ceResults?.find(item => 
                        item.tsym?.includes(`C${strike}`) && item.instname === 'OPTIDX'
                    );
                    peOption = peResults?.find(item => 
                        item.tsym?.includes(`P${strike}`) && item.instname === 'OPTIDX'
                    );
                }
                
                if (ceOption && peOption) {
                    if (!optionTokens[index.toLowerCase()]) {
                        optionTokens[index.toLowerCase()] = {};
                    }
                    if (!optionTokens[index.toLowerCase()][strike]) {
                        optionTokens[index.toLowerCase()][strike] = {};
                    }
                    
                    optionTokens[index.toLowerCase()][strike].ce = {
                        token: ceOption.token,
                        symbol: ceOption.tsym,
                        exchange: ceOption.exch || 'NFO'
                    };
                    optionTokens[index.toLowerCase()][strike].pe = {
                        token: peOption.token,
                        symbol: peOption.tsym,
                        exchange: peOption.exch || 'NFO'
                    };
                    
                    console.log(`✓ Found ${index} ${strike} options: CE=${ceOption.tsym}, PE=${peOption.tsym}`);
                } else {
                    console.log(`✗ Could not find both CE and PE options for ${index} ${strike}`);
                }
                
            } catch (error) {
                console.error(`Error finding options for ${index} ${strike}:`, error.message);
            }
        }
        
        console.log(`Total ${index} option strikes found:`, Object.keys(optionTokens[index.toLowerCase()] || {}).length);
        
    } catch (error) {
        console.error(`Error in findOptionTokens for ${index}:`, error);
    }
}

// Subscribe to straddle data
async function subscribeToStraddleData() {
    try {
        if (!shoonyaClient || !isLoggedIn) {
            console.log('Not logged in, cannot subscribe to straddle data');
            return;
        }
        
        console.log('🔄 Starting NIFTY straddle data subscription...');
        
        // Try known NIFTY 50 index tokens first
        const knownNiftyTokens = ['26009', '26000', '26001'];
        let niftyToken = null;
        let niftyQuote = null;
        
        for (const token of knownNiftyTokens) {
            try {
                console.log(`Trying NIFTY token: ${token}`);
                const quote = await shoonyaClient.getQuote('NSE', token);
                console.log(`Quote for token ${token}:`, quote);
                
                if (quote && quote.lp > 20000 && quote.lp < 30000) { // NIFTY should be in this range
                    niftyToken = token;
                    niftyQuote = quote;
                    console.log(`✓ Found valid NIFTY token: ${token} with price: ${quote.lp}`);
                    break;
                }
            } catch (error) {
                console.log(`Token ${token} failed:`, error.message);
            }
        }
        
        if (niftyToken && niftyQuote) {
            const niftySpot = parseFloat(niftyQuote.lp);
            const niftyATM = Math.round(niftySpot / 50) * 50;
            atmStrikes.nifty = niftyATM;
            
            console.log(`NIFTY Current Spot: ${niftySpot}, ATM Strike: ${niftyATM}`);
            
            // Generate wider strikes range to ensure we capture the actual lowest premium
            const strikes = [
                niftyATM - 200,
                niftyATM - 150,
                niftyATM - 100,
                niftyATM - 50,
                niftyATM,
                niftyATM + 50,
                niftyATM + 100,
                niftyATM + 150,
                niftyATM + 200
            ];
            
            await findOptionTokensWithExpiry('NIFTY', niftyATM, strikes, currentExpiry);
            
            // Subscribe to option data
            const tokens = [];
            Object.values(optionTokens.nifty || {}).forEach(strike => {
                Object.values(strike).forEach(option => {
                    tokens.push(`${option.exchange}|${option.token}`);
                });
            });
            
            if (tokens.length > 0) {
                console.log(`Subscribing to ${tokens.length} option tokens`);
                await shoonyaClient.subscribe(tokens);
            }
        } else {
            console.error('Could not get NIFTY spot price from any known token');
        }
        
    } catch (error) {
        console.error('Error subscribing to straddle data:', error);
    }
}

// Process straddle data
// Check if current time is within market hours (9:15 AM to 3:30 PM on weekdays)
function isMarketHours() {
    const now = new Date();
    const day = now.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    
    // Skip weekends
    if (day === 0 || day === 6) {
        return false;
    }
    
    const hours = now.getHours();
    const minutes = now.getMinutes();
    const currentTime = hours * 60 + minutes; // Convert to minutes
    
    const marketStart = 9 * 60 + 15; // 9:15 AM in minutes
    const marketEnd = 15 * 60 + 30;  // 3:30 PM in minutes
    
    return currentTime >= marketStart && currentTime <= marketEnd;
}

// Process straddle data with rate limiting
async function processStraddleData() {
    // Prevent overlapping processing
    if (isProcessingStraddle) {
        console.log('⏳ Straddle processing already in progress, skipping...');
        return;
    }
    
    isProcessingStraddle = true;
    
    try {
        // Check if market is open
        if (!isMarketHours()) {
            console.log('⏰ Market closed - skipping straddle processing');
            return;
        }
        
        if (!optionTokens.nifty || Object.keys(optionTokens.nifty).length === 0) {
            console.log('⚠️ No option tokens available for processing');
            return;
        }
        
        const niftyStraddleData = [];
        const currentTime = new Date();
        let failedStrikes = 0;
        
        console.log(`🔍 Processing ${Object.keys(optionTokens.nifty).length} strikes at ${currentTime.toLocaleTimeString()}`);
        
        for (const [strike, options] of Object.entries(optionTokens.nifty)) {
            try {
                if (options.ce && options.pe) {
                    // Add delay to prevent rate limiting
                    await new Promise(resolve => setTimeout(resolve, 200));
                    
                    const ceQuote = await shoonyaClient.getQuote('NFO', options.ce.token);
                    const peQuote = await shoonyaClient.getQuote('NFO', options.pe.token);
                    
                    if (ceQuote && peQuote && ceQuote.lp && peQuote.lp) {
                        const callLTP = parseFloat(ceQuote.lp);
                        const putLTP = parseFloat(peQuote.lp);
                        const straddlePremium = callLTP + putLTP;
                        
                        console.log(`📊 Strike ${strike}: CE=${callLTP}, PE=${putLTP}, Premium=${straddlePremium.toFixed(2)}`);
                        
                        niftyStraddleData.push({
                            strike: parseInt(strike),
                            call_ltp: callLTP,
                            put_ltp: putLTP,
                            straddle_premium: straddlePremium,
                            call_volume: parseInt(ceQuote.v || 0),
                            put_volume: parseInt(peQuote.v || 0),
                            timestamp: currentTime
                        });
                    }
                }
            } catch (error) {
                // Silently skip failed strikes like ShoonyaStraddle
                failedStrikes++;
            }
        }
        
        // Only process if we have at least 50% of strikes working
        const totalStrikes = Object.keys(optionTokens.nifty).length;
        const successRate = (niftyStraddleData.length / totalStrikes) * 100;
        
        if (successRate < 50) {
            console.log(`⚠️ Too many failed strikes (${failedStrikes}/${totalStrikes}). Skipping update to prevent false spikes.`);
            return;
        }
        
        if (niftyStraddleData.length > 0) {
            // Sort by strike price
            niftyStraddleData.sort((a, b) => a.strike - b.strike);
            
            // Find the strike with lowest premium (dynamic lowest premium tracking)
            const lowestPremiumStrike = niftyStraddleData.reduce((min, current) => 
                current.straddle_premium < min.straddle_premium ? current : min
            );
            
            // Update ATM strike to the lowest premium strike
            const newLowestStrike = lowestPremiumStrike.strike;
            const oldLowestStrike = atmStrikes.nifty;
            
            if (atmStrikes.nifty !== newLowestStrike) {
                console.log(`🎯 Lowest Premium Strike changed from ${atmStrikes.nifty} to ${newLowestStrike} (premium: ₹${lowestPremiumStrike.straddle_premium.toFixed(2)})`);
                atmStrikes.nifty = newLowestStrike;
            }
            
            // Mark the lowest premium strike for highlighting in the straddle table
            niftyStraddleData.forEach(item => {
                item.isLowestPremium = (item.strike === newLowestStrike);
            });
            
            // Update straddle data with marked lowest premium
            straddleData.nifty = niftyStraddleData;
            
            // Add lowest premium straddle to price chart data
            const lowestPremiumData = niftyStraddleData.find(item => item.isLowestPremium);
            if (lowestPremiumData) {
                // Update NIFTY premium tracking for spike alerts using lowest premium strike
                const oldPremium = niftyPremiumTracking.currentPremium;
                
                // Only update premium tracking if the change is reasonable (less than 20% jump)
                if (!oldPremium || Math.abs(lowestPremiumData.straddle_premium - oldPremium) / oldPremium < 0.2) {
                    updateNiftyPremiumTracking(lowestPremiumData.straddle_premium, lowestPremiumData.strike);
                    
                    console.log(`💰 Premium tracking: ${oldPremium?.toFixed(2) || 'null'} → ${lowestPremiumData.straddle_premium.toFixed(2)} (Strike: ${lowestPremiumData.strike})`);
                    
                    // Check for NIFTY premium spikes and generate alerts
                    const niftyAlerts = checkNiftyPremiumSpikes();
                    if (niftyAlerts.length > 0) {
                        console.log(`🚨 ${niftyAlerts.length} premium alerts generated`);
                        // Emit NIFTY alerts to all connected clients
                        io.emit('niftyPremiumAlerts', niftyAlerts);
                    }
                    
                    // Always add new live data points for lowest premium strike
                    priceData.nifty.push({
                        time: currentTime,
                        price: lowestPremiumData.straddle_premium,
                        strike: lowestPremiumData.strike
                    });
                    
                    console.log(`📈 Added chart data point: ${lowestPremiumData.straddle_premium.toFixed(2)} at ${currentTime.toLocaleTimeString()}`);
                } else {
                    console.log(`⚠️ Skipping premium update - too large change: ${oldPremium?.toFixed(2)} → ${lowestPremiumData.straddle_premium.toFixed(2)}`);
                }
                
                // Keep only last 2 hours of price data and filter for market hours
                const cutoffTime = new Date(currentTime.getTime() - (2 * 60 * 60 * 1000));
                const oldLength = priceData.nifty.length;
                priceData.nifty = priceData.nifty.filter(point => {
                    const pointTime = new Date(point.time);
                    const pointHours = pointTime.getHours();
                    const pointMinutes = pointTime.getMinutes();
                    const pointTimeInMinutes = pointHours * 60 + pointMinutes;
                    const marketStart = 9 * 60 + 15; // 9:15 AM
                    const marketEnd = 15 * 60 + 30;  // 3:30 PM
                    
                    return point.time > cutoffTime && 
                           pointTimeInMinutes >= marketStart && 
                           pointTimeInMinutes <= marketEnd;
                });
                
                if (priceData.nifty.length !== oldLength) {
                    console.log(`🧹 Cleaned chart data: ${oldLength} → ${priceData.nifty.length} points`);
                }
            }
            
            // Emit updated straddle data to all connected clients
            console.log(`📤 Emitting straddle data: ${niftyStraddleData.length} strikes, ${priceData.nifty.length} chart points`);
            io.emit('straddleData', {
                nifty: niftyStraddleData,
                priceData: priceData.nifty,
                lowestPremiumStrike: newLowestStrike,
                currentExpiry: currentExpiry
            });
            
            console.log(`📊 Updated NIFTY straddle data - ${niftyStraddleData.length} strikes - Lowest: ${newLowestStrike} (₹${lowestPremiumStrike.straddle_premium.toFixed(2)})`);
        } else {
            console.log('⚠️ No valid straddle data to emit - all strikes failed');
        }
        
    } catch (error) {
        console.error('❌ Error processing straddle data:', error);
    } finally {
        isProcessingStraddle = false;
    }
}

// Start server
const PORT = process.env.PORT || 3005;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`Nifty OI Tracker server running on port ${PORT}`);
    console.log(`Access the application at: http://65.20.82.55:${PORT}`);
});

// Graceful shutdown
process.on('SIGINT', () => {
    console.log('Shutting down gracefully...');
    if (shoonyaClient) {
        shoonyaClient.disconnect();
    }
    server.close(() => {
        console.log('Server closed');
        process.exit(0);
    });
});
