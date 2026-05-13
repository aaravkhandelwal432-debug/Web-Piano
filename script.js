const keyboard = document.querySelector("#keyboard");
const volumeControl = document.querySelector("#volume");
const toneControl = document.querySelector("#tone");
const sustainControl = document.querySelector("#sustain");
const instrument = document.querySelector(".instrument");
const modeButtons = document.querySelectorAll(".mode-button");

const notes = [
  { name: "C4", type: "white", key: "a" },
  { name: "C#4", type: "black", key: "w", after: 0 },
  { name: "D4", type: "white", key: "s" },
  { name: "D#4", type: "black", key: "e", after: 1 },
  { name: "E4", type: "white", key: "d" },
  { name: "F4", type: "white", key: "f" },
  { name: "F#4", type: "black", key: "t", after: 3 },
  { name: "G4", type: "white", key: "g" },
  { name: "G#4", type: "black", key: "y", after: 4 },
  { name: "A4", type: "white", key: "h" },
  { name: "A#4", type: "black", key: "u", after: 5 },
  { name: "B4", type: "white", key: "j" },
  { name: "C5", type: "white", key: "k" },
  { name: "D5", type: "white", key: "l" }
];

const noteMap = new Map();
const activeNotes = new Map();
let playMode = "normal";

let audioContext;
let masterGain;
let filterNode;
let compressorNode;

function noteToMidi(note) {
  const match = note.match(/^([A-G]#?)(\d)$/);
  const semitones = {
    C: 0, "C#": 1, D: 2, "D#": 3, E: 4, F: 5,
    "F#": 6, G: 7, "G#": 8, A: 9, "A#": 10, B: 11
  };
  const [, pitch, octave] = match;
  return (Number(octave) + 1) * 12 + semitones[pitch];
}

function midiToNote(midi) {
  const pitches = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return `${pitches[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

function noteToFrequency(note) {
  return 440 * Math.pow(2, (noteToMidi(note) - 69) / 12);
}

function getNotesForMode(rootNote) {
  const rootMidi = noteToMidi(rootNote);
  const modeOffsets = {
    normal: [0],
    sharp: [1],
    major: [0, 4, 7],
    minor: [0, 3, 7]
  };

  return modeOffsets[playMode].map((offset) => midiToNote(rootMidi + offset));
}

function setupAudio() {
  if (audioContext) {
    audioContext.resume();
    return;
  }

  const AudioEngine = window.AudioContext || window.webkitAudioContext;
  audioContext = new AudioEngine();
  masterGain = audioContext.createGain();
  filterNode = audioContext.createBiquadFilter();
  compressorNode = audioContext.createDynamicsCompressor();

  filterNode.type = "lowpass";
  filterNode.frequency.value = 5200;

  compressorNode.threshold.value = -18;
  compressorNode.knee.value = 18;
  compressorNode.ratio.value = 4;
  compressorNode.attack.value = 0.004;
  compressorNode.release.value = 0.18;

  masterGain.gain.value = Number(volumeControl.value);

  filterNode.connect(compressorNode);
  compressorNode.connect(masterGain);
  masterGain.connect(audioContext.destination);
}

function getToneSettings() {
  const settings = {
    classic: { cutoff: 5200, harmonics: [1, 0.45, 0.23, 0.12, 0.06] },
    bright: { cutoff: 7600, harmonics: [1, 0.62, 0.34, 0.2, 0.1] },
    mellow: { cutoff: 3200, harmonics: [1, 0.32, 0.14, 0.07, 0.035] }
  };

  return settings[toneControl.value];
}

function createVoice(note) {
  setupAudio();

  const now = audioContext.currentTime;
  const settings = getToneSettings();
  const gain = audioContext.createGain();
  const hammerGain = audioContext.createGain();
  const hammer = audioContext.createBufferSource();
  const frequency = noteToFrequency(note);

  const oscillators = settings.harmonics.map((level, index) => {
    const oscillator = audioContext.createOscillator();
    const harmonicGain = audioContext.createGain();

    oscillator.type = index === 0 ? "triangle" : "sine";
    oscillator.frequency.value = frequency * (index + 1);
    harmonicGain.gain.value = level;

    oscillator.connect(harmonicGain);
    harmonicGain.connect(gain);

    return oscillator;
  });

  const noiseBuffer = audioContext.createBuffer(1, audioContext.sampleRate * 0.035, audioContext.sampleRate);
  const noise = noiseBuffer.getChannelData(0);

  for (let index = 0; index < noise.length; index += 1) {
    noise[index] = (Math.random() * 2 - 1) * (1 - index / noise.length);
  }

  hammer.buffer = noiseBuffer;
  hammerGain.gain.setValueAtTime(0.045, now);
  hammerGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);

  filterNode.frequency.setTargetAtTime(settings.cutoff, now, 0.02);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.48, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.22, now + 0.18);
  gain.gain.exponentialRampToValueAtTime(0.055, now + Number(sustainControl.value) + 0.2);

  hammer.connect(hammerGain);
  hammerGain.connect(filterNode);
  gain.connect(filterNode);

  oscillators.forEach((oscillator) => oscillator.start(now));
  hammer.start(now);

  return { oscillators, gain };
}

function stopVoice(voice) {
  const now = audioContext.currentTime;
  const releaseTime = Math.max(0.08, Number(sustainControl.value) * 0.32);

  voice.gain.gain.cancelScheduledValues(now);
  voice.gain.gain.setValueAtTime(Math.max(voice.gain.gain.value, 0.0001), now);
  voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + releaseTime);

  voice.oscillators.forEach((oscillator) => {
    oscillator.stop(now + releaseTime + 0.04);
  });
}

function startNote(note) {
  if (activeNotes.has(note)) return;

  const playedNotes = getNotesForMode(note);
  const voices = playedNotes.map((playedNote) => createVoice(playedNote));

  activeNotes.set(note, { voices, playedNotes });
  setKeyGroupState(note, playedNotes, true);
  updatePlayingState();
}

function endNote(note) {
  const noteGroup = activeNotes.get(note);
  if (!noteGroup) return;

  noteGroup.voices.forEach((voice) => stopVoice(voice));
  activeNotes.delete(note);

  setKeyGroupState(note, noteGroup.playedNotes, false);
  updatePlayingState();
}

function setKeyState(note, isActive) {
  const key = document.querySelector(`[data-note="${note}"]`);
  if (key) key.classList.toggle("active", isActive);
}

function setKeyGroupState(rootNote, playedNotes, isActive) {
  setKeyState(rootNote, isActive);
  playedNotes.forEach((note) => setKeyState(note, isActive));
}

function updatePlayingState() {
  instrument.classList.toggle("playing", activeNotes.size > 0);
}

function stopAllNotes() {
  activeNotes.forEach((noteGroup, rootNote) => {
    noteGroup.voices.forEach((voice) => stopVoice(voice));
    setKeyGroupState(rootNote, noteGroup.playedNotes, false);
  });

  activeNotes.clear();
  updatePlayingState();
}

function buildKeyboard() {
  const whiteNotes = notes.filter((note) => note.type === "white");

  whiteNotes.forEach((note) => {
    const key = document.createElement("button");

    key.className = "key white";
    key.type = "button";
    key.dataset.note = note.name;
    key.innerHTML = `<span class="key-label">${note.key.toUpperCase()}</span>`;

    keyboard.appendChild(key);
    noteMap.set(note.key, note.name);
  });

  notes
    .filter((note) => note.type === "black")
    .forEach((note) => {
      const key = document.createElement("button");

      key.className = "key black";
      key.type = "button";
      key.dataset.note = note.name;
      key.style.left = `calc(${((note.after + 1) / whiteNotes.length) * 100}% - 3.5%)`;
      key.innerHTML = `<span class="key-label">${note.key.toUpperCase()}</span>`;

      keyboard.appendChild(key);
      noteMap.set(note.key, note.name);
    });
}

keyboard.addEventListener("pointerdown", (event) => {
  const key = event.target.closest(".key");
  if (!key) return;

  event.preventDefault();
  key.setPointerCapture(event.pointerId);
  startNote(key.dataset.note);
});

keyboard.addEventListener("pointerup", (event) => {
  const key = event.target.closest(".key");
  if (key) endNote(key.dataset.note);
});

keyboard.addEventListener("pointerleave", (event) => {
  const key = event.target.closest(".key");
  if (key) endNote(key.dataset.note);
});

keyboard.addEventListener("pointercancel", (event) => {
  const key = event.target.closest(".key");
  if (key) endNote(key.dataset.note);
});

document.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (event.repeat || !noteMap.has(key)) return;

  event.preventDefault();
  startNote(noteMap.get(key));
});

document.addEventListener("keyup", (event) => {
  const key = event.key.toLowerCase();
  if (!noteMap.has(key)) return;

  event.preventDefault();
  endNote(noteMap.get(key));
});

window.addEventListener("blur", () => {
  stopAllNotes();
});

volumeControl.addEventListener("input", () => {
  if (masterGain) masterGain.gain.value = Number(volumeControl.value);
});

toneControl.addEventListener("change", () => {
  if (!filterNode) return;
  filterNode.frequency.setTargetAtTime(getToneSettings().cutoff, audioContext.currentTime, 0.04);
});

modeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    playMode = button.dataset.mode;

    modeButtons.forEach((modeButton) => {
      modeButton.classList.toggle("active", modeButton === button);
    });

    stopAllNotes();
  });
});

buildKeyboard();
