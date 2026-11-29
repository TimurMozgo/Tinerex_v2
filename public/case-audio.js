// Procedural soundtrack adapted from ForaHub's CaseAudio. No audio files or network requests.
class TinerCaseAudio {
  constructor() { this.context = null; this.master = null; this.bus = null; this.sources = new Set(); this.muted = false; }
  unlock() {
    try {
      if (!this.context) {
        const Constructor = window.AudioContext || window.webkitAudioContext;
        if (!Constructor) return;
        const context = this.context = new Constructor();
        this.master = context.createGain(); this.master.gain.value = this.muted ? 0 : .55;
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -12; limiter.knee.value = 8; limiter.ratio.value = 5;
        limiter.attack.value = .003; limiter.release.value = .18;
        this.master.connect(limiter); limiter.connect(context.destination); this.newBus();
      }
      void this.context.resume().catch(() => {});
    } catch { /* Opening continues even when audio is unavailable. */ }
  }
  newBus() { if (!this.context || !this.master) return; this.bus = this.context.createGain(); this.bus.connect(this.master); }
  setMuted(muted) { this.muted = muted; if (this.context && this.master) this.master.gain.setTargetAtTime(muted ? 0 : .55, this.context.currentTime, .025); }
  track(source, tail) { this.sources.add(source); source.onended = () => { source.disconnect(); this.sources.delete(source); }; source.stop(tail); }
  tone(frequency, endFrequency, at, duration, volume, type = 'sine') {
    const context = this.context, oscillator = context.createOscillator(), gain = context.createGain();
    oscillator.type = type; oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(endFrequency, at + duration);
    gain.gain.setValueAtTime(.0001, at); gain.gain.exponentialRampToValueAtTime(volume, at + .015);
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(gain); gain.connect(this.bus); oscillator.start(at); this.track(oscillator, at + duration + .05);
  }
  noise(at, duration, volume, rising = false) {
    const context = this.context, buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate), data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain(); source.buffer = buffer;
    filter.type = 'bandpass'; filter.Q.value = .65;
    filter.frequency.setValueAtTime(rising ? 180 : 2100, at); filter.frequency.exponentialRampToValueAtTime(rising ? 1800 : 220, at + duration);
    gain.gain.setValueAtTime(.0001, at); gain.gain.exponentialRampToValueAtTime(volume, at + (rising ? duration * .85 : .012));
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    source.connect(filter); filter.connect(gain); gain.connect(this.bus); source.start(at); this.track(source, at + duration + .05);
  }
  cue(cue, index = 0) {
    if (cue === 'stop') { this.stop(); return; }
    if (cue === 'pause') { void this.context?.suspend().catch(() => {}); return; }
    if (cue === 'resume') { void this.context?.resume().catch(() => {}); return; }
    const context = this.context; if (!context || context.state !== 'running') return;
    const now = context.currentTime + .015, pitch = [1, .89, .75, 1, .89][index] ?? 1;
    if (cue === 'charge') {
      this.stop();
      for (const [base, level] of [[65, .13], [130, .065], [195, .025]]) {
        const oscillator = context.createOscillator(), gain = context.createGain(); oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(base * pitch, now);
        oscillator.frequency.exponentialRampToValueAtTime(base * 2.4 * pitch, now + 2.8);
        oscillator.frequency.exponentialRampToValueAtTime(base * 1.5 * pitch, now + 4.1);
        gain.gain.setValueAtTime(.0001, now); gain.gain.linearRampToValueAtTime(level * .25, now + .35);
        gain.gain.exponentialRampToValueAtTime(level, now + 2.8); gain.gain.linearRampToValueAtTime(level * .8, now + 3.8);
        gain.gain.exponentialRampToValueAtTime(.0001, now + 4.15);
        oscillator.connect(gain); gain.connect(this.bus); oscillator.start(now); this.track(oscillator, now + 4.2);
      }
      this.noise(now, 4.12, .11, true);
    } else if (cue === 'burst') {
      this.stop(); this.tone(150 * pitch, 38, now, .8, .65); this.noise(now, .85, .45);
      this.tone(780 * pitch, 210 * pitch, now, .65, .12, 'triangle'); this.tone(1170 * pitch, 390 * pitch, now + .025, .95, .06);
    } else if (cue === 'prize') {
      [523.25, 659.25, 783.99, 1046.5].forEach((note, i) => {
        const at = now + i * .09; this.tone(note, note, at, 1.45, .14);
        this.tone(note * 2.002, note * 2, at, 1.05, .025); this.tone(note, note, at + .22, 1.65, .028);
      });
    }
  }
  stop() {
    for (const source of this.sources) { try { source.stop(); } catch {} source.disconnect(); }
    this.sources.clear(); this.bus?.disconnect(); this.newBus();
  }
}
window.TinerCaseAudio = TinerCaseAudio;
