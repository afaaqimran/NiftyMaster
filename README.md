# Nifty Options Open Interest (OI) Tracker

A real-time options Open Interest tracking application built with Node.js and Shoonya API, based on the Nifty Straddle Tracker framework.

## Features

- **Real-time OI Tracking**: Monitor Open Interest changes for NIFTY options
- **Multiple Time Intervals**: Track OI changes over 5m, 10m, 15m, and 30m intervals
- **Interactive Web Interface**: User-friendly dashboard with live updates
- **Configurable Parameters**: Adjust underlying symbol, strike difference, options count, and refresh intervals
- **Shoonya API Integration**: Uses Shoonya API for reliable market data
- **Responsive Design**: Works on desktop and mobile devices

## Installation

1. Clone the repository:
```bash
git clone https://github.com/afaaqimran/Nifty-OI-Tracker.git
cd Nifty-OI-Tracker
```

2. Install dependencies:
```bash
npm install
```

3. Start the application:
```bash
./start.sh
```

Or manually:
```bash
node server.js
```

## Usage

1. **Access the Application**: Open your browser and navigate to `http://65.20.82.55:3003`

2. **Login**: Enter your Shoonya API credentials:
   - User ID
   - Password
   - 2FA/TOTP Code
   - Vendor Code
   - API Secret
   - IMEI

3. **Configure Settings**: Adjust the following parameters as needed:
   - Underlying Symbol (default: NIFTY)
   - Strike Difference (default: 50)
   - Options Count per side (default: 5)
   - Refresh Interval in seconds (default: 60)

4. **Monitor OI Data**: View real-time Open Interest data in the Call and Put options tables

## Configuration

### Default Settings
- **Underlying Symbol**: NIFTY
- **Strike Difference**: 50 points
- **Options Count**: 5 strikes on each side of ATM
- **Refresh Interval**: 60 seconds
- **OI Change Intervals**: 5, 10, 15, 30 minutes

### Customization
All parameters can be modified through the web interface without restarting the application.

## API Endpoints

- `POST /api/login` - Login with Shoonya credentials
- `GET /api/oi-data` - Get current OI data
- `POST /api/config` - Update configuration
- `GET /api/config` - Get current configuration

## WebSocket Events

- `oiUpdate` - Real-time OI data updates
- `connect` - Connection status
- `disconnect` - Disconnection status

## File Structure

```
nifty-oi-tracker/
├── server.js              # Main server file
├── shoonya-api.js         # Shoonya API wrapper
├── package.json           # Dependencies and scripts
├── start.sh              # Startup script
├── README.md             # This file
└── public/
    ├── index.html        # Main web interface
    └── app.js           # Frontend JavaScript
```

## Features Comparison with Original Python Script

| Feature | Python Script | Node.js App |
|---------|---------------|-------------|
| API | Kite Connect | Shoonya API |
| Interface | Terminal/Console | Web Browser |
| Real-time Updates | Console refresh | WebSocket |
| Configuration | Code modification | Web interface |
| Deployment | Local terminal | Web server |
| Multi-user | Single user | Multiple clients |

## Technical Details

### Backend (Node.js)
- Express.js web server
- Socket.IO for real-time communication
- Shoonya API integration
- Historical data storage and analysis

### Frontend (HTML/CSS/JS)
- Responsive web design
- Real-time data visualization
- Interactive configuration
- Socket.IO client

### Data Processing
- Automatic ATM strike calculation
- OI change percentage calculations
- Historical data management
- Strike classification (ITM/ATM/OTM)

## Troubleshooting

### Common Issues

1. **Login Failed**: Verify Shoonya API credentials
2. **No Data**: Check market hours and instrument availability
3. **Connection Issues**: Ensure stable internet connection
4. **Port Conflicts**: Change port in server.js if 3003 is occupied

### Logs
Check console output for detailed error messages and debugging information.

## Security Notes

- Never commit API credentials to version control
- Use environment variables for sensitive data in production
- Implement proper authentication for production deployment

## License

MIT License - see LICENSE file for details

## Support

For issues and questions, please create an issue in the GitHub repository.

## Acknowledgments

- Based on the Nifty Straddle Tracker framework
- Inspired by the original Python OI tracker script
- Uses Shoonya API for market data
