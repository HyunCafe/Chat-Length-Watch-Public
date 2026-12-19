// A small fixture for the regular estimator. All observations live in this page.
(() => {
  'use strict';
  const core = globalThis.ChatHandoffMeterCore;
  const byId = id => document.getElementById(id);
  const controls = ['repeat', 'add', 'reset', 'budget'].map(byId);
  const labels = {soon: 'Consider handoff', prepare: 'Prepare handoff', monitoring: 'Monitoring'};
  let chat;

  function observe(first, last) {
    const rows = [];
    for (let i = first; i <= last; i++) {
      for (const [role, letter, size] of [['user', 'a', 400], ['assistant', 'b', 1200]]) {
        rows.push({
          id: core.fingerprint(role, 'message-' + i),
          tokens: core.approximateTokens(letter.repeat(size)),
          role
        });
      }
    }
    chat = core.mergeObservations(chat, rows);
  }

  function display(action) {
    const counts = core.readCounts(chat);
    const plan = {...core.DEFAULTS, turnBudget: Number(byId('budget').value)};
    const state = core.computeProgress(counts.tokens, counts.userTurns, plan);
    byId('driver').textContent = 'Higher percentage from ' + state.driver;
    byId('percent').textContent = state.percent + '%';
    byId('signal').textContent = labels[state.status];
    for (const [field, count, limit, percent] of [
      ['text', counts.tokens, plan.tokenBudget, state.ratios.tokens],
      ['turn', counts.userTurns, plan.turnBudget, state.ratios.turns]
    ]) {
      byId(field + '-value').textContent =
        count.toLocaleString('en-US') + ' / ' + limit.toLocaleString('en-US') + '  ·  ' + percent + '%';
      byId(field + '-fill').style.width = Math.min(100, percent) + '%';
    }
    byId('result').textContent = action;
    byId('add').disabled = counts.userTurns >= 163;
  }

  function reset() {
    chat = {};
    byId('budget').value = '180';
    observe(1, 132);
    display('Each exchange adds one user turn and one reply. The first reminder comes from the turn count.');
  }

  if (!core) return;
  // Older embedded viewers may lack Array.at. This runs only on the demo page.
  if (!Array.prototype.at) {
    Object.defineProperty(Array.prototype, 'at', {
      configurable: true,
      writable: true,
      value(index) {
        const offset = Math.trunc(index) || 0;
        const position = offset < 0 ? this.length + offset : offset;
        return position < 0 || position >= this.length ? undefined : this[position];
      }
    });
  }
  byId('repeat').onclick = () => {
    const last = chat.userTurns;
    observe(last - 7, last);
    display('The last eight exchanges have familiar IDs. Added ' + (chat.userTurns - last) + ' user turns.');
  };
  byId('add').onclick = () => {
    observe(133, 163);
    display('31 new exchanges added. The text estimate is still below the first warning threshold.');
  };
  byId('budget').onchange = () => display('Only the budget changed. The message IDs, text estimate and turn count stayed the same.');
  byId('reset').onclick = reset;
  reset();
  for (const control of controls) control.disabled = false;
})();
