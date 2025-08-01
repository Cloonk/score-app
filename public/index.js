// index.js: script for the landing page that allows users to set up a new game.
// It dynamically renders player name inputs based on the selected number of
// participants and posts the game configuration to the server.

(() => {
  const gameTypeSelect = document.getElementById('gameType');
  const playerCountInput = document.getElementById('playerCount');
  const playersContainer = document.getElementById('playersContainer');
  const setupForm = document.getElementById('setupForm');

  // Render input fields for player names depending on the number of players.
  function renderPlayerInputs() {
    playersContainer.innerHTML = '';
    const count = parseInt(playerCountInput.value, 10) || 0;
    for (let i = 0; i < count; i++) {
      const label = document.createElement('label');
      label.textContent = `Spelare ${i + 1} namn`;
      label.setAttribute('for', `player-${i}`);
      const input = document.createElement('input');
      input.type = 'text';
      input.id = `player-${i}`;
      input.required = true;
      playersContainer.appendChild(label);
      playersContainer.appendChild(input);
    }
  }

  // Initial rendering of player inputs
  renderPlayerInputs();

  // Update the inputs whenever the number of players changes
  playerCountInput.addEventListener('change', renderPlayerInputs);
  playerCountInput.addEventListener('input', renderPlayerInputs);

  // Handle form submission: create a new session on the server
  setupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const gameType = gameTypeSelect.value;
    const count = parseInt(playerCountInput.value, 10);
    if (isNaN(count) || count < 2 || count > 6) {
      alert('Antal spelare måste vara mellan 2 och 6.');
      return;
    }
    const names = [];
    const inputs = playersContainer.querySelectorAll('input');
    inputs.forEach((input) => {
      const name = input.value.trim();
      if (name) names.push(name);
    });
    if (names.length !== count) {
      alert('Vänligen fyll i alla spelarnamn.');
      return;
    }
    try {
      const response = await fetch('/create-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameType, players: names }),
      });
      if (response.ok) {
        const { sessionId } = await response.json();
        window.location.href = `/game.html?sessionId=${sessionId}`;
      } else {
        const message = await response.text();
        alert('Kunde inte skapa spel: ' + message);
      }
    } catch (err) {
      console.error(err);
      alert('Ett fel inträffade när spelet skulle skapas.');
    }
  });
})();