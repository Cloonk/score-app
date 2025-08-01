// game.js: handles logic for an active game session.  The script connects
// to the server via Server‑Sent Events (SSE) to receive real‑time updates
// and provides forms for entering round results for both Chicago and Plump.

(() => {
  const urlParams = new URLSearchParams(window.location.search);
  const sessionId = urlParams.get('sessionId');
  if (!sessionId) {
    alert('Ingen session angiven.');
    return;
  }
  const scoreboardEl = document.getElementById('scoreboard');
  const historySection = document.getElementById('historySection');
  const addRoundBtn = document.getElementById('addRoundBtn');
  const roundFormContainer = document.getElementById('roundFormContainer');
  const endGameBtn = document.getElementById('endGameBtn');
  const statsSection = document.getElementById('statsSection');
  const statsTable = document.getElementById('statsTable');
  const gameTitle = document.getElementById('gameTitle');

  let session = null;
  let players = [];
  let gameType = '';

  // Track how many hand point distributions have occurred in the current
  // Chicago round.  For each new Chicago round this counter resets to 0.
  let currentHandCount = 0;

  // Fetch the initial session state from the server
  async function loadSession() {
    try {
      const res = await fetch(`/session?sessionId=${sessionId}`);
      if (res.ok) {
        session = await res.json();
        players = session.players;
        gameType = session.gameType;
        gameTitle.textContent = gameType === 'chicago' ? 'Chicago' : 'Plump';
        if (gameType === 'plump') {
          endGameBtn.classList.remove('hidden');
        }
        // Reset hand counter on initial load
        currentHandCount = 0;
        updateScoreboard();
      } else {
        const text = await res.text();
        alert('Kunde inte hämta session: ' + text);
      }
    } catch (err) {
      console.error(err);
      alert('Ett fel inträffade när session skulle hämtas.');
    }
  }

  // Update the scoreboard table based on current player scores
  function updateScoreboard() {
    if (!players || players.length === 0) return;
    let html = '<table><thead><tr><th>Spelare</th><th>Poäng</th><th>Ronder vunna</th></tr></thead><tbody>';
    players.forEach((p) => {
      html += `<tr><td>${p.name}</td><td>${p.points}</td><td>${p.roundsWon || 0}</td></tr>`;
    });
    html += '</tbody></table>';
    scoreboardEl.innerHTML = html;
    // If there is a winner in the session, show winner banner
    if (session && session.winnerIds) {
      const winners = players.filter((p) => session.winnerIds.includes(p.id)).map((p) => p.name);
      const banner = document.createElement('div');
      banner.style.marginTop = '15px';
      banner.style.padding = '10px';
      banner.style.backgroundColor = '#dff0d8';
      banner.style.border = '1px solid #c7e5b3';
      banner.style.borderRadius = '4px';
      banner.textContent = `Spelet avslutat! Vinnare: ${winners.join(', ')}`;
      scoreboardEl.appendChild(banner);
      addRoundBtn.disabled = true;
      endGameBtn.classList.add('hidden');
      showStats();
    }
    // Always update history when scoreboard updates
    updateHistory();
  }

  // Build and render history of past rounds/events.  History is rebuilt
  // whenever the session updates.  Each event object in session.rounds
  // contains information about what occurred (e.g. combos, bids, final
  // trick).  We display them in order.
  function updateHistory() {
    if (!session) return;
    const rounds = session.rounds || [];
    if (rounds.length === 0) {
      historySection.innerHTML = '';
      return;
    }
    let html = '<h2>Historik</h2>';
    // Show most recent events first by iterating from the end
    for (let i = rounds.length - 1; i >= 0; i--) {
      const r = rounds[i];
      html += '<div class="event">';
      if (r.type === 'chicago-hand') {
        html += `<strong>Chicago hand</strong><br/>`;
        Object.keys(r.combos).forEach((pid) => {
          const player = players.find((pl) => pl.id === pid);
          const combo = r.combos[pid];
          const inc = r.increases && r.increases[pid] !== undefined ? r.increases[pid] : 0;
          html += `${player ? player.name : pid}: ${formatCombo(combo)} (${inc >= 0 ? '+' : ''}${inc} poäng)<br/>`;
        });
      } else if (r.type === 'chicago-final') {
        html += `<strong>Chicago slutrunda</strong><br/>`;
        Object.keys(r.combos).forEach((pid) => {
          const player = players.find((pl) => pl.id === pid);
          const combo = r.combos[pid];
          const call = r.calls ? r.calls[pid] : 'none';
          const inc = r.increases && r.increases[pid] !== undefined ? r.increases[pid] : 0;
          let callText = '';
          if (call === 'success') callText = ' (Lyckad Chicago)';
          else if (call === 'fail') callText = ' (Misslyckad Chicago)';
          html += `${player ? player.name : pid}: ${formatCombo(combo)}${callText} (${inc >= 0 ? '+' : ''}${inc} poäng)<br/>`;
        });
        const winner = players.find((pl) => pl.id === r.finalWinnerId);
        if (winner) {
          html += `Sista sticket: ${winner.name}${r.finalOnTwo ? ' på tvåa' : ''}<br/>`;
        }
      } else if (r.type === 'plump') {
        html += `<strong>Plump runda</strong><br/>`;
        Object.keys(r.bids).forEach((pid) => {
          const player = players.find((pl) => pl.id === pid);
          const bid = r.bids[pid];
          const res = r.results[pid];
          const inc = r.increases && r.increases[pid] !== undefined ? r.increases[pid] : 0;
          html += `${player ? player.name : pid}: Bud ${bid}, Stick ${res} (${inc >= 0 ? '+' : ''}${inc} poäng)<br/>`;
        });
      }
      html += '</div>';
    }
    historySection.innerHTML = html;
  }

  // Helper to translate combo codes into friendly Swedish labels
  function formatCombo(value) {
    switch (value) {
      case 'par': return 'Par';
      case 'tvapar': return 'Två par';
      case 'triss': return 'Triss';
      case 'stege': return 'Stege';
      case 'farg': return 'Färg';
      case 'kak': return 'Kåk';
      case 'fyrtal': return 'Fyrtal';
      case 'fargstege': return 'Färgstege';
      case 'royalflush': return 'Royal Flush';
      case 'none':
      default: return 'Ingen';
    }
  }

  // SSE event listener to receive live updates
  function setupEventSource() {
    const es = new EventSource(`/events?sessionId=${sessionId}`);
    es.addEventListener('sessionUpdate', (event) => {
      try {
        const data = JSON.parse(event.data);
        session = data;
        players = session.players;
        updateScoreboard();
      } catch (err) {
        console.error('Failed to parse SSE data', err);
      }
    });
    es.onerror = () => {
      console.warn('SSE connection lost. Försöker ansluta igen...');
    };
  }

  // Show the round form for the appropriate game type
  function showRoundForm() {
    roundFormContainer.innerHTML = '';
    roundFormContainer.classList.remove('hidden');
    if (gameType === 'chicago') {
      // For Chicago we can award hand points twice before the final round.
      if (currentHandCount < 2) {
        buildChicagoHandForm();
      } else {
        buildChicagoFinalForm();
      }
    } else {
      buildPlumpForm();
    }
  }

  // Build form inputs for a Chicago round
  function buildChicagoFinalForm() {
    const form = document.createElement('form');
    form.classList.add('row');
    form.id = 'chicagoFinalForm';
    // Section for final trick winner
    const finalDiv = document.createElement('div');
    finalDiv.classList.add('col');
    finalDiv.style.flexBasis = '100%';
    finalDiv.innerHTML = '<label>Vinnare av sista sticket</label>';
    const selectWinner = document.createElement('select');
    selectWinner.id = 'finalWinner';
    players.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      selectWinner.appendChild(opt);
    });
    finalDiv.appendChild(selectWinner);
    const cbDiv = document.createElement('div');
    cbDiv.style.marginTop = '5px';
    const cbLabel = document.createElement('label');
    cbLabel.textContent = 'Vanns sticket med en tvåa? ';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = 'finalOnTwo';
    cbLabel.appendChild(cb);
    cbDiv.appendChild(cbLabel);
    finalDiv.appendChild(cbDiv);
    form.appendChild(finalDiv);

    // Section for each player: combination and Chicago call
    players.forEach((p) => {
      const playerRow = document.createElement('div');
      playerRow.classList.add('row');
      playerRow.style.alignItems = 'center';
      playerRow.style.marginTop = '10px';
      const nameCol = document.createElement('div');
      nameCol.classList.add('col');
      nameCol.innerHTML = `<strong>${p.name}</strong>`;
      playerRow.appendChild(nameCol);
      const comboCol = document.createElement('div');
      comboCol.classList.add('col');
      const comboLabel = document.createElement('label');
      comboLabel.textContent = 'Hand:';
      comboLabel.setAttribute('for', `combo-${p.id}`);
      const comboSelect = document.createElement('select');
      comboSelect.id = `combo-${p.id}`;
      // Options: none, par, tvåpar, triss, stege, färg, kåk, fyrtal, färgstege, royalflush
      const combos = [
        { value: 'none', label: 'Ingen' },
        { value: 'par', label: 'Par' },
        { value: 'tvapar', label: 'Två par' },
        { value: 'triss', label: 'Triss' },
        { value: 'stege', label: 'Stege' },
        { value: 'farg', label: 'Färg' },
        { value: 'kak', label: 'Kåk' },
        { value: 'fyrtal', label: 'Fyrtal' },
        { value: 'fargstege', label: 'Färgstege' },
        { value: 'royalflush', label: 'Royal Flush' },
      ];
      combos.forEach((c) => {
        const opt = document.createElement('option');
        opt.value = c.value;
        opt.textContent = c.label;
        comboSelect.appendChild(opt);
      });
      comboCol.appendChild(comboLabel);
      comboCol.appendChild(comboSelect);
      playerRow.appendChild(comboCol);
      const callCol = document.createElement('div');
      callCol.classList.add('col');
      const callLabel = document.createElement('label');
      callLabel.textContent = 'Chicago:';
      callLabel.setAttribute('for', `call-${p.id}`);
      const callSelect = document.createElement('select');
      callSelect.id = `call-${p.id}`;
      [
        { value: 'none', label: 'Ingen' },
        { value: 'success', label: 'Lyckad' },
        { value: 'fail', label: 'Misslyckad' },
      ].forEach((c) => {
        const opt = document.createElement('option');
        opt.value = c.value;
        opt.textContent = c.label;
        callSelect.appendChild(opt);
      });
      callCol.appendChild(callLabel);
      callCol.appendChild(callSelect);
      playerRow.appendChild(callCol);
      form.appendChild(playerRow);
    });
    // Buttons
    const actions = document.createElement('div');
    actions.style.marginTop = '15px';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.textContent = 'Spara runda';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Avbryt';
    cancelBtn.style.marginLeft = '10px';
    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);
    roundFormContainer.appendChild(form);
    // Cancel hides form
    cancelBtn.addEventListener('click', () => {
      roundFormContainer.classList.add('hidden');
      roundFormContainer.innerHTML = '';
    });
    // Submit handler
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      saveChicagoFinalRound(selectWinner.value, cb.checked);
    });
  }

  // Build form inputs for a Chicago hand point distribution (no final trick)
  function buildChicagoHandForm() {
    const form = document.createElement('form');
    form.classList.add('row');
    form.id = 'chicagoHandForm';
    players.forEach((p) => {
      const row = document.createElement('div');
      row.classList.add('row');
      row.style.alignItems = 'center';
      row.style.marginTop = '10px';
      const nameCol = document.createElement('div');
      nameCol.classList.add('col');
      nameCol.innerHTML = `<strong>${p.name}</strong>`;
      row.appendChild(nameCol);
      const comboCol = document.createElement('div');
      comboCol.classList.add('col');
      const comboLabel = document.createElement('label');
      comboLabel.textContent = 'Hand:';
      comboLabel.setAttribute('for', `handcombo-${p.id}`);
      const comboSelect = document.createElement('select');
      comboSelect.id = `handcombo-${p.id}`;
      const combos = [
        { value: 'none', label: 'Ingen' },
        { value: 'par', label: 'Par' },
        { value: 'tvapar', label: 'Två par' },
        { value: 'triss', label: 'Triss' },
        { value: 'stege', label: 'Stege' },
        { value: 'farg', label: 'Färg' },
        { value: 'kak', label: 'Kåk' },
        { value: 'fyrtal', label: 'Fyrtal' },
        { value: 'fargstege', label: 'Färgstege' },
        { value: 'royalflush', label: 'Royal Flush' },
      ];
      combos.forEach((c) => {
        const opt = document.createElement('option');
        opt.value = c.value;
        opt.textContent = c.label;
        comboSelect.appendChild(opt);
      });
      comboCol.appendChild(comboLabel);
      comboCol.appendChild(comboSelect);
      row.appendChild(comboCol);
      form.appendChild(row);
    });
    // Buttons
    const actions = document.createElement('div');
    actions.style.marginTop = '15px';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.textContent = 'Spara handpoäng';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Avbryt';
    cancelBtn.style.marginLeft = '10px';
    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);
    roundFormContainer.appendChild(form);
    // Cancel hides form
    cancelBtn.addEventListener('click', () => {
      roundFormContainer.classList.add('hidden');
      roundFormContainer.innerHTML = '';
    });
    // Submit handler
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      saveChicagoHandRound();
    });
  }

  // Compute and send Chicago round results to server
  async function saveChicagoFinalRound(finalWinnerId, finalOnTwo) {
    // Map combination values to points
    const comboPts = {
      none: 0,
      par: 1,
      tvapar: 2,
      triss: 3,
      stege: 4,
      farg: 5,
      kak: 6,
      fyrtal: 8,
      fargstege: 11,
      royalflush: 20,
    };
    const playersPoints = [];
    let maxIncrease = -Infinity;
    players.forEach((p) => {
      const comboSelect = document.getElementById(`combo-${p.id}`);
      const callSelect = document.getElementById(`call-${p.id}`);
      const combo = comboSelect.value;
      const call = callSelect.value;
      let increase = 0;
      if (call && call !== 'none') {
        // When a player has declared Chicago (success or fail) they receive
        // only the Chicago points and no combination or final trick points.
        increase = call === 'success' ? 15 : -15;
      } else {
        // Standard scoring: combination points plus points for winning the final trick
        increase += comboPts[combo] || 0;
        if (p.id === finalWinnerId) {
          increase += finalOnTwo ? 5 : 2;
        }
      }
      const newPoints = p.points + increase;
      playersPoints.push({ id: p.id, points: newPoints, roundWon: false });
      if (increase > maxIncrease) {
        maxIncrease = increase;
      }
    });
    // Determine round winners: players with the highest increase
    playersPoints.forEach((pp) => {
      if (pp.points - (players.find((pl) => pl.id === pp.id).points) === maxIncrease && maxIncrease > 0) {
        pp.roundWon = true;
      }
    });
    // Create round summary for storage
    const round = {
      type: 'chicago-final',
      finalWinnerId,
      finalOnTwo,
      combos: {},
      calls: {},
      increases: {},
    };
    players.forEach((p) => {
      const comboVal = document.getElementById(`combo-${p.id}`).value;
      const callVal = document.getElementById(`call-${p.id}`).value;
      round.combos[p.id] = comboVal;
      round.calls[p.id] = callVal;
    });
    playersPoints.forEach((pp) => {
      const prev = players.find((pl) => pl.id === pp.id).points;
      round.increases[pp.id] = pp.points - prev;
    });
    // Reset hand counter after final round
    currentHandCount = 0;
    // Send update to server
    await sendUpdate('round', {
      playersPoints,
      round,
    });
    // Hide form after saving
    roundFormContainer.classList.add('hidden');
    roundFormContainer.innerHTML = '';
    // Re-enable the add round button so a new round can be started
    if (gameType === 'chicago') {
      addRoundBtn.disabled = false;
    }
  }

  // Compute and send Chicago hand point distribution (non-final) to server
  async function saveChicagoHandRound() {
    const comboPts = {
      none: 0,
      par: 1,
      tvapar: 2,
      triss: 3,
      stege: 4,
      farg: 5,
      kak: 6,
      fyrtal: 8,
      fargstege: 11,
      royalflush: 20,
    };
    const playersPoints = [];
    let maxIncrease = -Infinity;
    const comboSelections = {};
    players.forEach((p) => {
      const comboSelect = document.getElementById(`handcombo-${p.id}`);
      const combo = comboSelect.value;
      comboSelections[p.id] = combo;
      let increase = comboPts[combo] || 0;
      const newPoints = p.points + increase;
      // For hand distributions we do not count these as won rounds, so
      // roundWon remains false for all players.
      playersPoints.push({ id: p.id, points: newPoints, roundWon: false });
      if (increase > maxIncrease) maxIncrease = increase;
    });
    // Round summary
    const round = {
      type: 'chicago-hand',
      combos: comboSelections,
      increases: {},
    };
    playersPoints.forEach((pp) => {
      const prev = players.find((pl) => pl.id === pp.id).points;
      round.increases[pp.id] = pp.points - prev;
    });
    // Increment hand counter
    currentHandCount += 1;
    // Send update
    await sendUpdate('round', {
      playersPoints,
      round,
    });
    roundFormContainer.classList.add('hidden');
    roundFormContainer.innerHTML = '';
    // After saving a hand distribution, automatically move to the next stage
    // if we are still within the same Chicago round.  The hand counter was
    // incremented above.  If fewer than 2 hand distributions have been
    // completed we open another hand form; otherwise we proceed to the
    // final form.
    if (gameType === 'chicago') {
      showRoundForm();
    }
  }

  // Build form inputs for a Plump round
  function buildPlumpForm() {
    const form = document.createElement('form');
    form.id = 'plumpForm';
    form.classList.add('row');
    players.forEach((p) => {
      const row = document.createElement('div');
      row.classList.add('row');
      row.style.alignItems = 'center';
      row.style.marginTop = '10px';
      const nameCol = document.createElement('div');
      nameCol.classList.add('col');
      nameCol.innerHTML = `<strong>${p.name}</strong>`;
      row.appendChild(nameCol);
      const bidCol = document.createElement('div');
      bidCol.classList.add('col');
      const bidLabel = document.createElement('label');
      bidLabel.textContent = 'Bud:';
      bidLabel.setAttribute('for', `bid-${p.id}`);
      const bidInput = document.createElement('input');
      bidInput.type = 'number';
      bidInput.min = '0';
      bidInput.id = `bid-${p.id}`;
      bidInput.value = '0';
      bidCol.appendChild(bidLabel);
      bidCol.appendChild(bidInput);
      row.appendChild(bidCol);
      const resCol = document.createElement('div');
      resCol.classList.add('col');
      const resLabel = document.createElement('label');
      resLabel.textContent = 'Stick:';
      resLabel.setAttribute('for', `res-${p.id}`);
      const resInput = document.createElement('input');
      resInput.type = 'number';
      resInput.min = '0';
      resInput.id = `res-${p.id}`;
      resInput.value = '0';
      resCol.appendChild(resLabel);
      resCol.appendChild(resInput);
      row.appendChild(resCol);
      form.appendChild(row);
    });
    // Buttons
    const actions = document.createElement('div');
    actions.style.marginTop = '15px';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.textContent = 'Spara runda';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Avbryt';
    cancelBtn.style.marginLeft = '10px';
    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);
    roundFormContainer.appendChild(form);
    roundFormContainer.classList.remove('hidden');
    // Cancel hides form
    cancelBtn.addEventListener('click', () => {
      roundFormContainer.classList.add('hidden');
      roundFormContainer.innerHTML = '';
    });
    // Submit handler
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      savePlumpRound();
    });
  }

  // Compute and send Plump round results to server
  async function savePlumpRound() {
    const playersPoints = [];
    let maxIncrease = -Infinity;
    const bids = {};
    const results = {};
    players.forEach((p) => {
      const bidInput = document.getElementById(`bid-${p.id}`);
      const resInput = document.getElementById(`res-${p.id}`);
      const bid = parseInt(bidInput.value, 10) || 0;
      const res = parseInt(resInput.value, 10) || 0;
      bids[p.id] = bid;
      results[p.id] = res;
      let increase = 0;
      if (res === bid) {
        if (bid === 0) {
          // Many players give 10 points for 0 sticks; some variants use 5.  We choose 10.
          increase = 10;
        } else if (bid >= 10) {
          increase = 100 + bid;
        } else {
          increase = 10 + bid;
        }
      } else {
        increase = 0;
      }
      const newPoints = p.points + increase;
      playersPoints.push({ id: p.id, points: newPoints, roundWon: false });
      if (increase > maxIncrease) {
        maxIncrease = increase;
      }
    });
    // Determine round winners: players who gained points and had the highest increase
    playersPoints.forEach((pp) => {
      const prevPts = players.find((pl) => pl.id === pp.id).points;
      const gained = pp.points - prevPts;
      if (gained === maxIncrease && gained > 0) {
        pp.roundWon = true;
      }
    });
    // Round summary
    const round = {
      type: 'plump',
      bids,
      results,
      increases: {},
    };
    playersPoints.forEach((pp) => {
      const prev = players.find((pl) => pl.id === pp.id).points;
      round.increases[pp.id] = pp.points - prev;
    });
    await sendUpdate('round', {
      playersPoints,
      round,
    });
    roundFormContainer.classList.add('hidden');
    roundFormContainer.innerHTML = '';
  }

  // Send update to server
  async function sendUpdate(eventName, data) {
    try {
      const res = await fetch('/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, event: eventName, data }),
      });
      if (!res.ok) {
        const txt = await res.text();
        console.error('Server error:', txt);
        alert('Det gick inte att uppdatera rundan: ' + txt);
      }
    } catch (err) {
      console.error(err);
      alert('Nätverksfel vid uppdatering.');
    }
  }

  // End game for Plump: determine winners and notify server
  async function endGame() {
    // Determine highest score
    let maxPts = -Infinity;
    players.forEach((p) => {
      if (p.points > maxPts) maxPts = p.points;
    });
    const winnerIds = players.filter((p) => p.points === maxPts).map((p) => p.id);
    await sendUpdate('end', { winnerIds });
    addRoundBtn.disabled = true;
    endGameBtn.classList.add('hidden');
    showStats();
  }

  // Fetch and display cumulative statistics for all players
  async function showStats() {
    try {
      const res = await fetch('/stats');
      if (res.ok) {
        const statObj = await res.json();
        // Build stats table
        let html = '<tr><th>Spelare</th><th>Vinster</th><th>Antal spel</th><th>Snittpoäng</th><th>Ronder vunna</th></tr>';
        Object.keys(statObj).forEach((name) => {
          const s = statObj[name];
          const avg = s.totalGames > 0 ? (s.totalPoints / s.totalGames).toFixed(1) : '0';
          html += `<tr><td>${name}</td><td>${s.totalWins}</td><td>${s.totalGames}</td><td>${avg}</td><td>${s.totalRoundsWon}</td></tr>`;
        });
        statsTable.innerHTML = html;
        statsSection.classList.remove('hidden');
      }
    } catch (err) {
      console.error('Failed to load stats', err);
    }
  }

  // Attach event listeners
  addRoundBtn.addEventListener('click', () => {
    // When starting a new round in Chicago reset hand counter and disable the
    // button until the final stage is complete.  For Plump we simply show
    // the form.
    if (gameType === 'chicago') {
      currentHandCount = 0;
      addRoundBtn.disabled = true;
    }
    showRoundForm();
  });
  endGameBtn.addEventListener('click', endGame);

  // Initialize
  loadSession().then(() => {
    setupEventSource();
  });
})();