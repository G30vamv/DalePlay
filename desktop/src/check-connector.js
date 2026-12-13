(() => {
  let step = 0;
  const toggle = document.getElementById('preview-toggle');
  document.getElementById('preview').addEventListener('snapshot', ({ detail: state }) => {
    if (!state) return;
    const { paused, position } = state;
    if (step === 0 && paused && Math.abs(position - 12) < .1) {
      step++;
      toggle.click();
    } else if (step === 1 && !paused && position > 12.4) {
      step++;
      toggle.click();
    } else if (step === 2 && paused && position > 12.4) {
      step++;
      document.getElementById('preview-position').value = 37;
      document.getElementById('preview-seek').click();
    } else if (step === 3 && !paused && position >= 51) {
      step++;
      toggle.click();
    }
  });
})();
