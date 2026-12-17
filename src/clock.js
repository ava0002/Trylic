const {performance} = require('node:perf_hooks');

// Windows can publish the same whole second more than once. Keep an
// independent clock between samples and correct small errors gradually.
function stabilize(sample, previous, now = performance.now()) {
  if (!sample?.is_playing || !previous?.playback.is_playing ||
      sample.item.id !== previous.playback.item.id) return sample;
  const elapsed = now - previous.at;
  if (elapsed > 1800 || elapsed < 0) return sample;
  const expected = previous.playback.progress_ms + elapsed * (previous.playback.rate ?? 1);
  const error = sample.progress_ms - expected;
  if (Math.abs(error) > 1450) return sample; // seek
  const correction = Math.max(-elapsed * 0.12, Math.min(elapsed * 0.12, error * 0.14));
  return {...sample, progress_ms: Math.max(0, expected + correction)};
}

module.exports = { stabilize };
