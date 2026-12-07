# Quiz app

Log in as the admin, write quiz questions (question, 4 answers, correct answer, time limit), then run a live game that players join from their phones.

## How a game works
1. On the Questions page click **Start game**. This opens **Game control** (`/host`, admin only) on your own laptop or phone. It has the buttons but no QR code.
2. Open the **display screen** (`/screen`) on the projector or TV. It needs no login, has no buttons and follows the game by itself, showing the QR code, PIN, lobby, questions and results. Players scan the QR code (or open `/join` and type the PIN), pick a nickname and land in the lobby, where everyone can see who has joined. On Game control, click a name to remove someone.
3. Click **Start game** on Game control. Each question shows on the display screen and on the phones with a countdown. The question ends when time runs out or everyone has answered.
   After the name, players take a selfie with the front camera (or skip it and get their initials). Photos are kept only in server memory, are shown above names in the lobby, leaderboard and podium, and are deleted when the game is closed.
4. Scoring: a correct answer is worth 500–1000 points depending on speed (1000 for an instant answer, 500 at the last second). Wrong or no answer: 0.
5. After each question the display screen shows the answer counts and the top 5; phones show correct/wrong, points and rank. **Next question** moves on, and the last one shows the final podium.

## Sound questions (guess the song)
In the question editor, search for a song under **Sound**, play the preview, and click **Use**. The clip is Apple's free 30-second iTunes preview (no account or key needed). It plays on the display screen's speakers when the question starts; phones only show "Listen to the song on the big screen". The song name stays hidden until the answer is revealed.

Browsers only allow a page to play sound after someone has clicked on it, so click **Turn on sound** once on the display screen after opening it.

Phones that lose connection (screen lock, switching apps) reconnect by themselves and keep their score. A game lives in server memory, so restarting or redeploying the server ends it.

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
- Live updates use WebSockets on `/ws` (works on Render, including the free tier). Only one game runs at a time.
- **Questions are stored in `data/questions.json`.** On Render's free tier the disk is wiped on every redeploy and restart, so questions would be lost. Fix it with a persistent disk (paid, set `DATA_DIR` to its mount path), a database, or run this on a Raspberry Pi.
- Free Render web services sleep when idle, and sleeping also clears login sessions.
- There is one admin account, set through environment variables. Never put the password in the code.
- Rate limiting allows 10 login attempts per 15 minutes per address. The site sends no-index headers so search engines skip it.
