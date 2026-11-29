# RailWayMK-Server

Railway-based hosting control panel for websites and Discord bots.

## Development

- Node.js 20+
- npm install
- npm run dev

## Current scope

This initial version contains the monochrome dashboard UI with local demo data. Discord OAuth2, Railway API operations, persistent storage, deployment workers, and enforced resource limits are not connected yet.

## Production

- npm run build
- npm run start

The application listens on `0.0.0.0` and uses the `PORT` environment variable when provided.
