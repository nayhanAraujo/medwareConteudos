export const wakeBufferFrames = 25 // 40 ms PCM frames from the realtime worklet.

export function bufferWakeFrame(buffer: ArrayBuffer[], frame: ArrayBuffer) {
  buffer.push(frame)
  if (buffer.length > wakeBufferFrames) buffer.shift()
}

export function studioMicLevel(frame: ArrayBuffer) {
  const samples = new Int16Array(frame, 0, Math.floor(frame.byteLength / 2))
  if (!samples.length) return 0
  let energy = 0
  for (const sample of samples) energy += sample * sample
  const rms = Math.sqrt(energy / samples.length) / 32768
  return Math.round(Math.min(1, Math.max(0, (rms - 0.01) / 0.17)) * 32) / 32
}

// Convert the worklet's 24 kHz PCM into the detector's 16 kHz PCM, averaging
// across each 1.5-sample window before decimation.
export function wakePcm16(frame: ArrayBuffer) {
  const source = new Int16Array(frame)
  const samples = new Int16Array(Math.floor(source.length / 3) * 2)
  for (let input = 0, output = 0; output < samples.length; input += 3, output += 2) {
    samples[output] = Math.round((2 * source[input]! + source[input + 1]!) / 3)
    samples[output + 1] = Math.round((source[input + 1]! + 2 * source[input + 2]!) / 3)
  }
  return samples
}
