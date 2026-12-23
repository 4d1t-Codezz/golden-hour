/** What can be said about a sound without hearing it. */
export function describeSound(samples, sampleRate) {
  const step = 20;
  let energy = 0;
  let weighted = 0;
  for (let hz = step; hz < 16000; hz += step) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < samples.length; i++) {
      const angle = (2 * Math.PI * hz * i) / sampleRate;
      re += samples[i] * Math.cos(angle);
      im += samples[i] * Math.sin(angle);
    }
    const power = re * re + im * im;
    energy += power;
    weighted += power * hz;
  }
  const loudest = samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  return { milliseconds: (1000 * samples.length) / sampleRate, peakDb: 20 * Math.log10(loudest), centroidHz: weighted / energy };
}
