// --- Get references to all the HTML elements ---
const mainButton = document.getElementById('main-button');
const chatLog = document.getElementById('chat-log');

let mediaRecorder;
let audioChunks = [];
let sessionId = null;
let audioContext; // This will hold the Web Audio API context for reliable playback

// --- Check for browser support ---
if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    alert('Your browser does not support audio recording.');
}

// --- Session Management ---
function manageSession() {
    const params = new URLSearchParams(window.location.search);
    sessionId = params.get('session_id');
    if (!sessionId) {
        sessionId = crypto.randomUUID();
        window.location.search = `?session_id=${sessionId}`;
    }
}

// --- Attach function to the main button click ---
mainButton.addEventListener('click', handleMainButtonClick);

let currentState = 'idle'; // States: 'idle', 'recording', 'processing', 'speaking'

function handleMainButtonClick() {
    // This is the most important part of the fix.
    // We create or resume the AudioContext on EVERY button click.
    if (!audioContext) {
        try {
            audioContext = new (window.AudioContext || window.webkitAudioContext)();
        } catch (e) {
            addMessageToLog("Error: Your browser does not support the Web Audio API, which is required for playback.", 'agent-message');
            return;
        }
    } else if (audioContext.state === 'suspended') {
        audioContext.resume();
    }

    if (currentState === 'idle') {
        startRecording();
    } else if (currentState === 'recording') {
        stopRecording();
    }
}

// --- Core Functions ---

function startRecording() {
    if (currentState !== 'idle') return;

    updateUI('recording');
    navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
        mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
        audioChunks = [];
        mediaRecorder.ondataavailable = e => audioChunks.push(e.data);
        mediaRecorder.onstop = processAudio;
        mediaRecorder.start();
    }).catch(err => {
        console.error("Error starting recording:", err);
        addMessageToLog("Could not start recording. Please allow microphone access.", 'agent-message');
        updateUI('idle');
    });
}

function stopRecording() {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
        updateUI('processing');
    }
}

async function processAudio() {
    const blob = new Blob(audioChunks, { type: 'audio/webm' });
    const formData = new FormData();
    formData.append('file', blob, 'recording.webm');

    try {
        const response = await fetch(`/agent/chat/${sessionId}`, {
            method: 'POST',
            body: formData
        });
        const data = await response.json();
        if (response.ok) {
            updateUISuccess(data);
        } else {
            throw new Error(data.error || "An unknown server error occurred.");
        }
    } catch (err) {
        console.error("Error from server:", err);
        addMessageToLog(`Error: ${err.message}`, 'agent-message');
        updateUI('idle');
    }
}

async function playAudio(audioUrl) {
    try {
        const response = await fetch(audioUrl);
        const arrayBuffer = await response.arrayBuffer();
        const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
        const source = audioContext.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(audioContext.destination);
        
        source.onended = () => {
            console.log("Playback finished, starting next recording.");
            startRecording();
        };
        
        source.start(0);
    } catch (err) {
        console.error("Web Audio API playback failed.", err);
        addMessageToLog("(Autoplay failed. Please press the button to record again.)", 'agent-message');
        updateUI('idle');
    }
}

// --- UI and Helper Functions ---

function addMessageToLog(text, type) {
    const messageElement = document.createElement('div');
    messageElement.classList.add('chat-message', type);
    messageElement.textContent = text;
    chatLog.appendChild(messageElement);
    chatLog.scrollTop = chatLog.scrollHeight;
}

function updateUI(state) {
    currentState = state;
    if (state === 'idle') {
        mainButton.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" x2="12" y1="19" y2="22"></line></svg>`;
        mainButton.classList.remove('btn-recording');
        mainButton.disabled = false;
    } else if (state === 'recording') {
        mainButton.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24" fill="white" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="10" height="10" x="7" y="7" rx="1"></rect></svg>`;
        mainButton.classList.add('btn-recording');
        mainButton.disabled = false;
    } else if (state === 'processing') {
        mainButton.innerHTML = `<div class="spinner"></div>`;
        mainButton.classList.remove('btn-recording');
        mainButton.disabled = true;
    } else if (state === 'speaking') {
        mainButton.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;
        mainButton.disabled = true;
    }
}

async function updateUISuccess(data) {
    addMessageToLog(data.user_transcript, 'user-message');
    addMessageToLog(data.llm_response, 'agent-message');
    
    updateUI('speaking');
    await playAudio(data.audio_url);
}

// --- Initial Load ---
manageSession();
addMessageToLog("Hello! I'm your voice agent. Click the microphone to talk to me.", 'agent-message');
updateUI('idle');
