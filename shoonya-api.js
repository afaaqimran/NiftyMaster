const WebSocket = require('ws');
const axios = require('axios');
const crypto = require('crypto');

class ShoonyaAPI {
    constructor() {
        this.baseUrl = 'https://api.shoonya.com/NorenWClientTP/';
        this.ws = null;
        this.sessionToken = null;
        this.userId = null;
        this.callbacks = {};
    }

    // Generate SHA-256 hash
    generateHash(password) {
        return crypto.createHash('sha256').update(password).digest('hex');
    }

    // Login to Shoonya API
    async login(userId, password, twoFA, vendor_code, api_secret, imei) {
        try {
            const hashedPassword = this.generateHash(password);
            const appKey = this.generateHash(`${userId}|${api_secret}`);

            const loginData = {
                uid: userId,
                pwd: hashedPassword,
                factor2: twoFA,
                vc: vendor_code,
                appkey: appKey,
                imei: imei,
                source: 'API'
            };

            const response = await axios.post(`${this.baseUrl}QuickAuth`, loginData);
            
            if (response.data.stat === 'Ok') {
                this.sessionToken = response.data.susertoken;
                this.userId = userId;
                return { success: true, data: response.data };
            } else {
                return { success: false, error: response.data.emsg };
            }
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    // Get option chain
    async getOptionChain(exchange, tradingsymbol, strikePrice, count = 10) {
        try {
            const data = {
                uid: this.userId,
                actid: this.userId,
                exch: exchange,
                tsym: tradingsymbol,
                strprc: strikePrice.toString(),
                cnt: count.toString()
            };

            const response = await axios.post(`${this.baseUrl}GetOptionChain`, data);
            return response.data;
        } catch (error) {
            console.error('Error fetching option chain:', error);
            return null;
        }
    }

    // Get quotes
    async getQuotes(exchange, token) {
        try {
            const data = {
                uid: this.userId,
                exch: exchange,
                token: token
            };

            const response = await axios.post(`${this.baseUrl}GetQuotes`, data);
            return response.data;
        } catch (error) {
            console.error('Error fetching quotes:', error);
            return null;
        }
    }

    // Search instruments
    async searchInstruments(exchange, searchText) {
        try {
            const data = {
                uid: this.userId,
                exch: exchange,
                stext: searchText
            };

            const response = await axios.post(`${this.baseUrl}SearchScrip`, data);
            return response.data;
        } catch (error) {
            console.error('Error searching instruments:', error);
            return null;
        }
    }

    // Get time price series (historical data)
    async getTimePriceSeries(exchange, token, startTime, endTime, interval = '1') {
        try {
            const data = {
                uid: this.userId,
                exch: exchange,
                token: token,
                st: startTime,
                et: endTime,
                intrv: interval
            };

            const response = await axios.post(`${this.baseUrl}TPSeries`, data);
            return response.data;
        } catch (error) {
            console.error('Error fetching time price series:', error);
            return null;
        }
    }

    // Connect to WebSocket for live data
    connectWebSocket() {
        return new Promise((resolve, reject) => {
            if (!this.sessionToken) {
                reject(new Error('Not logged in'));
                return;
            }

            this.ws = new WebSocket('wss://api.shoonya.com/NorenWSTP/');
            
            this.ws.on('open', () => {
                console.log('WebSocket connected');
                // Send connection message
                const connectMsg = {
                    t: 'c',
                    uid: this.userId,
                    actid: this.userId,
                    susertoken: this.sessionToken,
                    source: 'API'
                };
                this.ws.send(JSON.stringify(connectMsg));
                resolve();
            });

            this.ws.on('message', (data) => {
                try {
                    const message = JSON.parse(data);
                    this.handleWebSocketMessage(message);
                } catch (error) {
                    console.error('Error parsing WebSocket message:', error);
                }
            });

            this.ws.on('error', (error) => {
                console.error('WebSocket error:', error);
                reject(error);
            });

            this.ws.on('close', () => {
                console.log('WebSocket disconnected');
            });
        });
    }

    // Handle WebSocket messages
    handleWebSocketMessage(message) {
        if (message.t === 'tk' || message.t === 'tf') {
            // Price update
            const token = message.tk;
            if (this.callbacks[token]) {
                this.callbacks[token](message);
            }
        }
    }

    // Subscribe to live data
    subscribe(exchange, token, callback) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            console.error('WebSocket not connected');
            return false;
        }

        this.callbacks[token] = callback;
        
        const subscribeMsg = {
            t: 't',
            k: `${exchange}|${token}`
        };
        
        this.ws.send(JSON.stringify(subscribeMsg));
        return true;
    }

    // Unsubscribe from live data
    unsubscribe(exchange, token) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            return false;
        }

        delete this.callbacks[token];
        
        const unsubscribeMsg = {
            t: 'u',
            k: `${exchange}|${token}`
        };
        
        this.ws.send(JSON.stringify(unsubscribeMsg));
        return true;
    }

    // Close WebSocket connection
    disconnect() {
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
        this.callbacks = {};
    }
}

module.exports = ShoonyaAPI;
