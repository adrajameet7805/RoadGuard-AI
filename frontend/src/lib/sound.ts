/** A short two-tone beep generated with Web Audio (no audio file to ship).
 * Browsers may block audio before the first click on the page; that is
 * swallowed on purpose, since a missing beep must never break the app. */
let ctx: AudioContext | null = null;

export function playAlertSound(): void {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = ctx ?? new AC();
    void ctx.resume();
    const t0 = ctx.currentTime;
    [880, 660].forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + i * 0.16 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.16 + 0.14);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(t0 + i * 0.16);
      osc.stop(t0 + i * 0.16 + 0.15);
    });
  } catch {
    /* ignore */
  }
}
