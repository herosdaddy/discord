# Scope hosten
1. `.env.example` in `.env` umbenennen, Keys eintragen (Solana-Tracker-Key: solanatracker.io, Gratis-Plan 2.500 Anfragen/Monat). APP_PASSWORD setzen, sonst kann jeder deine Credits verbrauchen (Benutzername beliebig).
2. Lokal: `npm start`, dann http://localhost:3000 (Node ab 22.9, kein npm install nötig).
3. Online (Render, Railway, VPS): Ordner hochladen, Start-Befehl `npm start`, die Werte aus .env als Environment Variables eintragen. Reines Webspace/Netlify-Drop reicht nicht.
