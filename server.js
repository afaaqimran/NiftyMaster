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
        
        shoonyaClient = new ShoonyaAPI();
        const result = await shoonyaClient.login(userId, password, twoFA, vendorCode, apiSecret, imei);
        
        if (result.success) {
            isLoggedIn = true;
            await shoonyaClient.connectWebSocket();
            
            // Start OI tracking
            startOITracking();
            
            res.json({ success: true, message: 'Login successful' });
        } else {
            res.json({ success: false, error: result.error });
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

// Socket.IO connection handling
io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);
    
    // Send current OI data to new client
    if (Object.keys(oiData).length > 0) {
        socket.emit('oiUpdate', oiData);
    }
    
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
        const niftyQuote = await shoonyaClient.getQuotes('NSE', '26000'); // NIFTY token
        if (!niftyQuote || niftyQuote.stat !== 'Ok') {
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
                const ceQuote = await shoonyaClient.getQuotes('NFO', ceOption.token);
                
                if (ceQuote && ceQuote.stat === 'Ok') {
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
                const peQuote = await shoonyaClient.getQuotes('NFO', peOption.token);
                
                if (peQuote && peQuote.stat === 'Ok') {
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

// Start server
const PORT = process.env.PORT || 3003;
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
