const axios = require('axios');
const crypto = require('crypto');
const sha256 = require('sha256');

class ShoonyaAPI {
    constructor() {
        this.baseUrl = 'https://api.shoonya.com/NorenWClientTP';
        this.sessionToken = null;
        this.userId = null;
        this.websocket = null;
        this.subscriptions = new Map();
    }

    async login(username, password, apiKey, apiSecret, totp) {
        try {
            // Validate required parameters
            if (!username || !password || !apiKey || !apiSecret || !totp) {
                return { 
                    success: false, 
                    message: 'Missing required parameters: username, password, apiKey, apiSecret, and TOTP are all required' 
                };
            }

            // Validate TOTP format (should be 6 digits)
            if (!/^\d{6}$/.test(totp)) {
                return { 
                    success: false, 
                    message: 'TOTP must be exactly 6 digits' 
                };
            }

            // Generate app key hash using the correct official method
            // Official format: sha256(userid + "|" + api_secret)
            const u_app_key = `${username}|${apiSecret}`;
            const appKeyHash = sha256(u_app_key);
            
            // Prepare login data - using official Shoonya API format
            const loginData = {
                source: 'API',
                apkversion: 'js:1.0.0',  // Official format
                uid: username,
                pwd: sha256(password),
                factor2: totp,
                vc: apiKey,  // vendor_code
                appkey: appKeyHash,
                imei: 'abc1234'
            };

            console.log('Login attempt for user:', username);
            console.log('Request URL:', `${this.baseUrl}/QuickAuth`);

            // Create the JSON string
            const jDataString = JSON.stringify(loginData);
            console.log('Login data:', loginData);
            console.log('jData string length:', jDataString.length);

            // Validate that the JSON is properly formed
            try {
                JSON.parse(jDataString);
                console.log('✓ JSON validation passed');
            } catch (jsonError) {
                console.error('✗ JSON validation failed:', jsonError.message);
                return { success: false, message: 'Invalid JSON format in request data' };
            }

            // Try sending as raw form data string WITHOUT URL encoding the JSON
            const formDataString = `jData=${jDataString}`;
            console.log('Sending request...');
            console.log('Form data string:', formDataString);

            const response = await axios.post(`${this.baseUrl}/QuickAuth`, formDataString, {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Accept': 'application/json'
                },
                timeout: 30000
            });

            console.log('Shoonya API response status:', response.status);
            console.log('Shoonya API response:', response.data);

            // Check for successful response
            if (response.data && response.data.stat === 'Ok') {
                this.sessionToken = response.data.susertoken;
                this.userId = username;
                
                console.log('Shoonya login successful for user:', username);
                return { success: true, message: 'Login successful' };
            } else {
                // Handle various error response formats
                let errorMessage = 'Login failed';
                
                if (response.data) {
                    if (response.data.emsg) {
                        errorMessage = response.data.emsg;
                    } else if (response.data.message) {
                        errorMessage = response.data.message;
                    } else if (typeof response.data === 'string') {
                        errorMessage = response.data;
                    } else {
                        errorMessage = JSON.stringify(response.data);
                    }
                }
                
                console.error('Shoonya login failed:', errorMessage);
                return { success: false, message: errorMessage };
            }
        } catch (error) {
            console.error('Shoonya login error:', error.message);
            
            if (error.response) {
                console.error('HTTP Status:', error.response.status);
                console.error('Response Headers:', error.response.headers);
                console.error('Response Data:', error.response.data);
                
                let errorMessage = 'Login failed';
                
                if (error.response.data) {
                    if (typeof error.response.data === 'string') {
                        errorMessage = error.response.data;
                    } else if (error.response.data.emsg) {
                        errorMessage = error.response.data.emsg;
                    } else if (error.response.data.message) {
                        errorMessage = error.response.data.message;
                    } else {
                        errorMessage = JSON.stringify(error.response.data);
                    }
                }
                
                return { success: false, message: errorMessage };
            } else if (error.request) {
                console.error('No response received:', error.request);
                return { success: false, message: 'Network error - no response from Shoonya server' };
            } else {
                console.error('Request setup error:', error.message);
                return { success: false, message: `Request error: ${error.message}` };
            }
        }
    }

    async getQuote(exchange, token) {
        if (!this.sessionToken) {
            throw new Error('Not logged in');
        }

        try {
            const params = {
                uid: this.userId,
                exch: exchange,
                token: token
            };

            const jDataString = JSON.stringify(params);
            const formDataString = `jData=${jDataString}&jKey=${this.sessionToken}`;

            const response = await axios.post(`${this.baseUrl}/GetQuotes`, formDataString, {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                timeout: 10000
            });

            if (response.data && response.data.stat === 'Ok') {
                return {
                    lp: parseFloat(response.data.lp || 0), // Last price
                    bp1: parseFloat(response.data.bp1 || 0), // Best bid price
                    sp1: parseFloat(response.data.sp1 || 0), // Best ask price
                    volume: parseInt(response.data.volume || 0),
                    oi: parseInt(response.data.oi || 0), // Open interest
                    token: response.data.token,
                    tsym: response.data.tsym
                };
            } else {
                console.error(`Quote error for token ${token}:`, response.data);
                return null;
            }
        } catch (error) {
            console.error(`Error getting quote for token ${token}:`, error.message);
            return null;
        }
    }

    async searchInstruments(exchange, searchText) {
        try {
            const results = await this.searchScrip(exchange, searchText);
            return {
                stat: 'Ok',
                values: results
            };
        } catch (error) {
            return {
                stat: 'Not_Ok',
                emsg: error.message
            };
        }
    }

    async searchScrip(exchange, searchText) {
        if (!this.sessionToken) {
            throw new Error('Not logged in');
        }

        try {
            const params = {
                uid: this.userId,
                exch: exchange,
                stext: searchText
            };

            const jDataString = JSON.stringify(params);
            const formDataString = `jData=${jDataString}&jKey=${this.sessionToken}`;

            const response = await axios.post(`${this.baseUrl}/SearchScrip`, formDataString, {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                timeout: 10000
            });

            if (response.data && response.data.stat === 'Ok') {
                return response.data.values || [];
            } else {
                throw new Error(response.data?.emsg || 'Failed to search scrip');
            }
        } catch (error) {
            console.error('Search scrip error:', error.message);
            throw error;
        }
    }

    async searchSymbols(exchange, searchText) {
        if (!this.sessionToken) {
            throw new Error('Not logged in');
        }

        try {
            const data = {
                uid: this.userId,
                exch: exchange,
                stext: searchText
            };

            const response = await axios.post(`${this.baseUrl}/SearchScrip`, data, {
                headers: {
                    'Authorization': `Bearer ${this.sessionToken}`,
                    'Content-Type': 'application/json'
                }
            });

            if (response.data && response.data.stat === 'Ok') {
                return response.data.values || [];
            } else {
                console.error('Search error:', response.data);
                return [];
            }
        } catch (error) {
            console.error('Error searching symbols:', error.message);
            return [];
        }
    }

    async getOptionChain(symbol, expiry) {
        if (!this.sessionToken) {
            throw new Error('Not logged in');
        }

        try {
            // Search for option symbols
            const searchResults = await this.searchSymbols('NFO', symbol);
            
            // Filter by expiry and return call/put pairs
            const options = searchResults.filter(item => 
                item.tsym.includes(expiry) && 
                (item.tsym.includes('CE') || item.tsym.includes('PE'))
            );

            return options;
        } catch (error) {
            console.error('Error getting option chain:', error.message);
            return [];
        }
    }

    async subscribe(symbols) {
        // This is a placeholder for WebSocket subscription
        // In a real implementation, you would establish a WebSocket connection
        // and subscribe to real-time data feeds
        console.log('Subscribing to symbols:', symbols);
        
        symbols.forEach(symbol => {
            this.subscriptions.set(symbol, true);
        });
        
        return true;
    }

    async unsubscribe(symbols) {
        console.log('Unsubscribing from symbols:', symbols);
        
        symbols.forEach(symbol => {
            this.subscriptions.delete(symbol);
        });
        
        return true;
    }

    isSubscribed(symbol) {
        return this.subscriptions.has(symbol);
    }

    async getPositions() {
        if (!this.sessionToken) {
            throw new Error('Not logged in');
        }

        try {
            const data = {
                uid: this.userId,
                actid: this.userId
            };

            const response = await axios.post(`${this.baseUrl}/PositionBook`, data, {
                headers: {
                    'Authorization': `Bearer ${this.sessionToken}`,
                    'Content-Type': 'application/json'
                }
            });

            if (response.data && response.data.stat === 'Ok') {
                return response.data;
            } else {
                console.error('Positions error:', response.data);
                return null;
            }
        } catch (error) {
            console.error('Error getting positions:', error.message);
            return null;
        }
    }

    async logout() {
        if (!this.sessionToken) {
            return true;
        }

        try {
            const data = {
                uid: this.userId
            };

            await axios.post(`${this.baseUrl}/Logout`, data, {
                headers: {
                    'Authorization': `Bearer ${this.sessionToken}`,
                    'Content-Type': 'application/json'
                }
            });

            this.sessionToken = null;
            this.userId = null;
            this.subscriptions.clear();
            
            console.log('Logged out successfully');
            return true;
        } catch (error) {
            console.error('Logout error:', error.message);
            return false;
        }
    }
}

module.exports = ShoonyaAPI;
