const logEl = document.getElementById('log');
const userTextEl = document.getElementById('userText');
const assistantTextEl = document.getElementById('assistantText');
const startBtn = document.getElementById('startBtn');
const voiceSelect = document.getElementById('voiceSelect');
const difficultySel = document.getElementById('difficulty');
const assistantAudio = document.getElementById('assistantAudio');

let pc; // RTCPeerConnection
let dc; // RTCDataChannel
let micStream;
let promptsData = null;
let currentLevel = 'A2';
let currentIndex = 0;
let awaitingAnswer = false; // true when we have spoken a prompt and wait for user's English

startBtn.addEventListener('click', start);

function log(msg, data) {
  const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logEl.textContent += `\n${line}`;
  if (data) logEl.textContent += `\n${JSON.stringify(data, null, 2)}`;
  logEl.scrollTop = logEl.scrollHeight;
}

async function start() {
  startBtn.disabled = true;
  assistantTextEl.textContent = '';
  userTextEl.textContent = '';

  try {
    // Load prompts once
    if (!promptsData) {
      promptsData = await fetch('/prompts.json').then(r => r.json());
    }
    currentLevel = difficultySel.value || 'A2';
    currentIndex = 0;
    awaitingAnswer = false;
    // 1) Prepare PeerConnection and media
    const iceServers = [{ urls: ['stun:stun.l.google.com:19302'] }];
    pc = new RTCPeerConnection({ iceServers });

    // Play remote audio
    pc.ontrack = (e) => {
      const [stream] = e.streams;
      assistantAudio.srcObject = stream;
    };

    // Log ICE/state
    pc.oniceconnectionstatechange = () => log(`ice: ${pc.iceConnectionState}`);
    pc.onconnectionstatechange = () => log(`pc: ${pc.connectionState}`);

    // Data channel for events
    dc = pc.createDataChannel('oai-events');
    dc.onopen = () => {
      log('datachannel open');
      bootstrapSession();
    };
    dc.onmessage = (ev) => handleEvent(ev);

    // Mic stream
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micStream.getTracks().forEach((t) => pc.addTrack(t, micStream));

    // Some backends require a video track; add a tiny dummy track as fallback
    addDummyVideoTrack(pc);

    // 2) Create local offer
    const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
    await pc.setLocalDescription(offer);

    // 3) Ask our server for an ephemeral session (JWT)
    const session = await fetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voice: voiceSelect.value, difficulty: difficultySel.value })
    }).then(r => r.json());

    if (!session || !session.client_secret) {
      throw new Error('Failed to obtain ephemeral session. Check server logs.');
    }

    // 4) Send our SDP to Realtime to get an answer SDP
    const sdpResp = await fetch(`https://api.openai.com/v1/realtime?model=${encodeURIComponent(session.model || 'gpt-realtime')}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${session.client_secret.value}`,
        'Content-Type': 'application/sdp'
      },
      body: offer.sdp
    });

    if (!sdpResp.ok) {
      const text = await sdpResp.text();
      throw new Error(`Realtime SDP exchange failed: ${text}`);
    }
    const answer = { type: 'answer', sdp: await sdpResp.text() };
    await pc.setRemoteDescription(answer);

    log('Connected. Speak after the cue.');
  } catch (err) {
    console.error(err);
    log('Error: ' + err.message);
    startBtn.disabled = false;
  }
}

function handleEvent(ev) {
  try {
    const msg = JSON.parse(ev.data);
    // Very simple handling of common events
    switch (msg.type) {
      case 'input_audio_buffer.speech_started':
        log('speech_started');
        break;
      case 'input_audio_buffer.speech_stopped':
        log('speech_stopped');
        // If we were waiting for an answer, trigger evaluation and the next prompt
        if (awaitingAnswer) {
          awaitingAnswer = false; // prevent double triggers
          queueEvaluationAndNext();
        }
        break;
      case 'response.output_text.delta':
        assistantTextEl.textContent += msg.delta || '';
        break;
      case 'response.output_text.done':
        assistantTextEl.textContent += '\n';
        break;
      case 'response.refusal.delta':
        assistantTextEl.textContent += msg.delta || '';
        break;
      case 'response.audio.delta':
        // audio handled via ontrack; ignore
        break;
      case 'response.completed':
        log('response.completed');
        break;
      case 'input_audio_buffer.transcript.delta':
        // partial user transcript
        userTextEl.textContent += msg.delta || '';
        break;
      case 'input_audio_buffer.transcript.done':
        userTextEl.textContent += '\n';
        break;
      default:
        // Fallback: log unknown events
        if (!['response.audio.delta'].includes(msg.type)) {
          log('event', msg);
        }
    }
  } catch (_) {
    // Non-JSON message
    log('msg', ev.data);
  }
}

function sendEvent(payload) {
  if (dc?.readyState === 'open') {
    dc.send(JSON.stringify(payload));
  }
}

function bootstrapSession() {
  // Configure session
  sendEvent({
    type: 'session.update',
    session: {
      turn_detection: { type: 'server_vad', silence_duration_ms: 600 },
      input_audio_transcription: { model: 'whisper-1', language: 'en' },
    }
  });

  // Kick off with the first curated prompt only; do not evaluate yet
  speakNextPromptOnly();
}

function addDummyVideoTrack(pc) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 16, height: 16 });
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const stream = canvas.captureStream(1);
  const [track] = stream.getVideoTracks();
  track.enabled = false; // keep it muted
  pc.addTrack(track, stream);
}

window.addEventListener('beforeunload', () => {
  dc?.close();
  pc?.close();
  micStream?.getTracks().forEach(t => t.stop());
});

function getCurrentItem() {
  const list = (promptsData && promptsData[currentLevel]) || [];
  if (list.length === 0) return null;
  const idx = Math.min(currentIndex, list.length - 1);
  return { item: list[idx], listLen: list.length };
}

function advanceIndex(listLen) {
  currentIndex += 1;
  if (currentIndex >= listLen) {
    currentIndex = 0; // loop for now; later we can end the session
  }
}

function speakNextPromptOnly() {
  const cur = getCurrentItem();
  if (!cur) { log('No prompts for this level'); return; }
  const { item } = cur;
  const promptText = item.jp;
  sendEvent({
    type: 'response.create',
    response: {
      instructions: `Start the drill. Speak exactly this Japanese prompt and then stop, waiting silently: "${promptText}". Do NOT evaluate yet and do NOT reveal English.`,
    }
  });
  awaitingAnswer = true;
}

function queueEvaluationAndNext() {
  const cur = getCurrentItem();
  if (!cur) { log('No prompts for this level'); return; }
  const { item, listLen } = cur;
  const nextIndex = (currentIndex + 1) % listLen;
  const nextItem = promptsData[currentLevel][nextIndex];

  const ref = item.en;
  const nextPrompt = nextItem.jp;

  sendEvent({
    type: 'response.create',
    response: {
      instructions: `Evaluate the learner's last English answer in Japanese (max one short sentence). Reference answer: "${ref}" (accept close paraphrases). Then speak the model answer once in English. Finally, speak this exact next Japanese prompt and then stop, waiting silently: "${nextPrompt}". Do NOT invent prompts.`,
    }
  });

  // Move to next item and wait for the next user answer
  advanceIndex(listLen);
  awaitingAnswer = true;
}
