# Quiz app (step 1: admin login + question editor)

Log in as the admin, then add, edit, and delete quiz questions (question, 4 answers, correct answer, time limit). The live game (WebSockets, player join codes, scoring) is the next step.

## Run locally (Node 20+)
```
npm install
cp .env.example .env     # then edit the values in .env
npm run dev
```
Open http://localhost:3000 and log in with the username and password from `.env`.

## Deploy on Render
1. Push this folder to its own GitHub repo.
2. Render → New → **Web Service** → pick the repo.
3. Build command: `npm install`  ·  Start command: `npm start`
4. Environment variables: `ADMIN_USER`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `NODE_ENV=production`.

## Things to know
- **Questions are stored in `data/questions.json`.** On Render's free tier the disk is wiped on every redeploy and restart, so questions would be lost. Fix it with a persistent disk (paid, set `DATA_DIR` to its mount path), a database, or run this on a Raspberry Pi.
- Free Render web services sleep when idle, and sleeping also clears login sessions.
- There is one admin account, set through environment variables. Never put the password in the code.
- Rate limiting allows 10 login attempts per 15 minutes per address. The site sends no-index headers so search engines skip it.
