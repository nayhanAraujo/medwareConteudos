export const wakeBufferFrames = 25 // 40 ms PCM frames from the realtime worklet.

export function bufferWakeFrame(buffer: ArrayBuffer[], frame: ArrayBuffer) {
  buffer.push(frame)
  if (buffer.length > wakeBufferFrames) buffer.shift()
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
