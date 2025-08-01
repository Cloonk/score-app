const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const crypto = require('crypto');

/*
 * Simple HTTP server with Server‑Sent Events (SSE) to support a lightweight
 * real‑time scoring application for the games Chicago and Plump.  This server
 * exposes endpoints for creating sessions, updating game state and streaming
 * state changes to connected clients.  It also serves static assets from the
 * `public` folder.
 */

// In‑memory database for active sessions.  Each session holds metadata
// (gameType, players) and per‑player score information.  Sessions are keyed
// by a randomly generated identifier.  A `sessions` object allows us to
// quickly look up a session when handling updates or serving initial state.
let sessions = {};

// Stats aggregated across finished games.  Stats are keyed by player name so
// that a single person can play across multiple sessions and still see their
// cumulative results.  Stored values include total wins, total games played,
// sum of points and a running count of rounds won.
let stats = {};

// Clients connected via SSE for a given session.  When state changes we
// iterate over the responses stored here and push the updated session to
// each client.  Structure: { [sessionId]: Set<http.ServerResponse> }
const clients = {};

// Load persistent data from disk on startup.  Persisted data lives in
// `data.json` adjacent to this script.  If the file is missing or cannot
// be parsed the server continues with empty state.  Sessions are not
// persisted because they represent live games, but cumulative stats are
// restored.
const dataFile = path.join(__dirname, 'data.json');
function loadPersistentStats() {
  try {
    if (fs.existsSync(dataFile)) {
      const raw = fs.readFileSync(dataFile, 'utf8');
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object') {
        stats = obj.stats || {};
      }
    }
  } catch (err) {
    console.error('Failed to load persistent stats:', err);
  }
}

// Persist statistics to disk.  Stats are written after every game has been
// concluded via an `end` event.  Should writing fail the process logs the
// error but continues running.
function savePersistentStats() {
  try {
    fs.writeFileSync(dataFile, JSON.stringify({ stats }, null, 2));
  } catch (err) {
    console.error('Failed to save persistent stats:', err);
  }
}

// Helper to generate a unique identifier for sessions.  We use the
// crypto.randomUUID API where available (Node v14+), otherwise fall back
// to a simple hex string.  A session ID is a short, URL‑safe string.
function generateSessionId() {
  if (crypto.randomUUID) {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return crypto.randomBytes(8).toString('hex');
}

// Broadcast an event to all SSE clients of a given session.  The SSE format
// consists of lines beginning with `event:` and `data:` followed by a blank
// line.  Each event uses a custom name (`sessionUpdate`) to allow the
// client‑side EventSource to distinguish between event types if needed.
function broadcastSession(sessionId) {
  const session = sessions[sessionId];
  if (!session || !clients[sessionId]) return;
  const data = JSON.stringify(session);
  for (const res of Array.from(clients[sessionId])) {
    try {
      res.write(`event: sessionUpdate\ndata: ${data}\n\n`);
    } catch (err) {
      // remove dead connections
      clients[sessionId].delete(res);
    }
  }
}

// Compute per‑player statistics when a game ends.  Called when a
// session sends an `end` update.  The function updates the global `stats`
// object with new totals and increments.  It expects that the session
// contains a `winnerIds` array listing the player IDs who tied or won and
// that each player object contains a `points` property with their final
// score and a `roundsWon` counter.
function updateStatsFromSession(session) {
  const { players, winnerIds } = session;
  players.forEach((player) => {
    const name = player.name;
    if (!stats[name]) {
      stats[name] = {
        totalWins: 0,
        totalGames: 0,
        totalPoints: 0,
        totalRoundsWon: 0,
      };
    }
    const s = stats[name];
    s.totalGames += 1;
    s.totalPoints += player.points;
    s.totalRoundsWon += player.roundsWon || 0;
    if (winnerIds && winnerIds.includes(player.id)) {
      s.totalWins += 1;
    }
  });
  savePersistentStats();
}

// Basic MIME type mapping for static files.  Only a handful of types are
// included because the application serves a small set of resources.  Any
// unknown extension defaults to plain text.
const mimeTypes = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

// Serve static files from the `public` directory.  If the requested path
// resolves to a file it is streamed to the client.  Otherwise a 404 is
// returned.  A special case allows requests without an extension to map
// to `.html` (e.g. `/game` serves `game.html`).
function serveStaticFile(filePath, res) {
  let resolved = path.join(__dirname, 'public', filePath);
  if (!path.extname(resolved)) {
    // append .html if no extension provided
    resolved += '.html';
  }
  fs.readFile(resolved, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not Found');
    }
    const ext = path.extname(resolved);
    res.writeHead(200, {
      'Content-Type': mimeTypes[ext] || 'text/plain',
    });
    res.end(data);
  });
}

// Main HTTP server handler.  Routes requests based on method and path.
const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
  const pathname = parsedUrl.pathname;
  // CORS headers for API endpoints
  const setCorsHeaders = () => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  };
  // Handle preflight requests
  if (req.method === 'OPTIONS') {
    setCorsHeaders();
    res.writeHead(200);
    res.end();
    return;
  }
  // SSE endpoint
  if (pathname === '/events' && req.method === 'GET') {
    const sessionId = parsedUrl.searchParams.get('sessionId');
    if (!sessionId || !sessions[sessionId]) {
      res.writeHead(404);
      res.end('Session not found');
      return;
    }
    setCorsHeaders();
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    // Send an initial comment to establish the stream
    res.write(': connected\n\n');
    // Ensure we have a client list for this session
    if (!clients[sessionId]) clients[sessionId] = new Set();
    clients[sessionId].add(res);
    // Send the current session state immediately
    const data = JSON.stringify(sessions[sessionId]);
    res.write(`event: sessionUpdate\ndata: ${data}\n\n`);
    // Remove the client when the connection closes
    req.on('close', () => {
      if (clients[sessionId]) clients[sessionId].delete(res);
    });
    return;
  }
  // API: create session
  if (pathname === '/create-session' && req.method === 'POST') {
    setCorsHeaders();
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        const { gameType, players } = JSON.parse(body || '{}');
        if (!gameType || !Array.isArray(players) || players.length < 2) {
          res.writeHead(400);
          return res.end('Invalid request');
        }
        const sessionId = generateSessionId();
        const sessionPlayers = players.map((name) => {
          const id = generateSessionId();
          return { id, name: name.trim(), points: 0, roundsWon: 0 };
        });
        sessions[sessionId] = {
          id: sessionId,
          gameType,
          players: sessionPlayers,
          rounds: [],
          winnerIds: null,
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ sessionId }));
      } catch (err) {
          res.writeHead(500);
          res.end('Server error');
      }
    });
    return;
  }
  // API: update session (round update or end game)
  if (pathname === '/update' && req.method === 'POST') {
    setCorsHeaders();
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const { sessionId, event, data } = payload;
        const session = sessions[sessionId];
        if (!session) {
          res.writeHead(404);
          return res.end('Session not found');
        }
        if (event === 'round') {
          // Update points and rounds from the client
          const { playersPoints, round } = data;
          // Update players
          playersPoints.forEach((p) => {
            const player = session.players.find((pl) => pl.id === p.id);
            if (player) {
              player.points = p.points;
              player.roundsWon = (player.roundsWon || 0) + (p.roundWon ? 1 : 0);
            }
          });
          // Push a deep copy of round to session.history.  We clone to avoid
          // unintentional mutations by clients later on.
          session.rounds.push(JSON.parse(JSON.stringify(round)));
          // Determine winner for Chicago if any player crosses 52 points
          if (session.gameType === 'chicago') {
            const winners = session.players.filter((pl) => pl.points >= 52);
            if (winners.length > 0 && !session.winnerIds) {
              session.winnerIds = winners.map((pl) => pl.id);
              updateStatsFromSession(session);
            }
          }
          // For plump we don't auto determine winner; user must send end event
        } else if (event === 'end') {
          // Expect data.winnerIds array
          session.winnerIds = Array.isArray(data.winnerIds)
            ? data.winnerIds
            : null;
          updateStatsFromSession(session);
        }
        // Broadcast updated session state
        broadcastSession(sessionId);
        res.writeHead(200);
        res.end('OK');
      } catch (err) {
        res.writeHead(500);
        res.end('Server error');
      }
    });
    return;
  }
  // API: get session state
  if (pathname === '/session' && req.method === 'GET') {
    setCorsHeaders();
    const sessionId = parsedUrl.searchParams.get('sessionId');
    if (!sessionId || !sessions[sessionId]) {
      res.writeHead(404);
      return res.end('Session not found');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(sessions[sessionId]));
    return;
  }
  // API: get stats
  if (pathname === '/stats' && req.method === 'GET') {
    setCorsHeaders();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(stats));
    return;
  }
  // Serve static content
  if (req.method === 'GET') {
    const filePath = pathname === '/' ? 'index.html' : pathname.substring(1);
    return serveStaticFile(filePath, res);
  }
  // Fallback for unknown routes
  res.writeHead(404);
  res.end('Not Found');
});

// Load persisted statistics before starting the server
loadPersistentStats();

// Start listening on port 8080.  If this port is unavailable the error is
// logged.  The front‑end can connect to this port to create sessions and
// receive updates.
const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});