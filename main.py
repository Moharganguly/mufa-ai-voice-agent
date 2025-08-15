from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
import shutil
import os
import uuid
import subprocess
import logging

# Import the new services and schemas
from services import stt, llm, tts
from schemas import ChatResponse, ErrorResponse

# --- Logging Setup ---
logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')

# --- FastAPI App Setup ---
app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- Directory and Path Setup ---
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
STATIC_DIR = os.path.join(BASE_DIR, "static")
os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(STATIC_DIR, exist_ok=True)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")


# --- In-Memory Datastore for Chat History ---
chat_histories = {}


# --- HTML Frontend Endpoint ---
@app.get("/", response_class=FileResponse)
async def read_index():
    """Serves the index.html file as the main page."""
    return "index.html"


# ==============================================================================
# --- 🚀 Day 14: Refactored Conversational Agent Endpoint 🚀 ---
# ==============================================================================
@app.post("/agent/chat/{session_id}", response_model=ChatResponse, responses={500: {"model": ErrorResponse}})
async def agent_chat(session_id: str, file: UploadFile = File(...)):
    """
    This refactored endpoint manages a full conversation with memory,
    using separated services for each step of the pipeline.
    """
    try:
        # 1. Save and Convert Audio
        file_id = str(uuid.uuid4())
        raw_path = os.path.join(UPLOAD_DIR, f"{file_id}.webm")
        with open(raw_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
        
        wav_path = os.path.join(UPLOAD_DIR, f"{file_id}.wav")
        command = [stt.FFMPEG_PATH, "-i", raw_path, "-acodec", "pcm_s16le", "-ar", "16000", wav_path]
        subprocess.run(command, check=True, capture_output=True, text=True)
        logging.info(f"[{session_id}] Audio saved and converted to WAV.")

        # 2. Transcribe Audio to Text (STT)
        user_transcript = stt.transcribe_audio(wav_path)
        if not user_transcript:
            user_transcript = "(User said nothing)"
        logging.info(f"[{session_id}] Transcription complete: '{user_transcript}'")

        # 3. Get LLM Response
        history = chat_histories.get(session_id, [])
        
        # THIS IS THE FIX: Add the user's message to the history BEFORE calling the LLM.
        history.append({"role": "user", "parts": [{"text": user_transcript}]})
        
        llm_response_text = llm.get_llm_response(history)
        
        # Now, add the LLM's response to the history
        history.append({"role": "model", "parts": [{"text": llm_response_text}]})
        chat_histories[session_id] = history
        logging.info(f"[{session_id}] LLM response received.")

        # 4. Convert LLM Response to Speech (TTS)
        audio_file_name = f"{file_id}_response.mp3"
        final_audio_path = os.path.join(UPLOAD_DIR, audio_file_name)
        tts.generate_audio(llm_response_text, final_audio_path)
        final_audio_url = f"/uploads/{audio_file_name}"
        logging.info(f"[{session_id}] Final audio generated.")
        
        # 5. Return the successful response
        return ChatResponse(
            is_error=False,
            user_transcript=user_transcript,
            llm_response=llm_response_text,
            audio_url=final_audio_url
        )

    except Exception as e:
        logging.error(f"[{session_id}] An error occurred in the chat pipeline: {e}", exc_info=True)
        
        fallback_text = "I'm having trouble connecting right now. Please try again later."
        fallback_audio_path = os.path.join(UPLOAD_DIR, "fallback.mp3")
        
        if not os.path.exists(fallback_audio_path):
            tts.generate_audio(fallback_text, fallback_audio_path)
            
        fallback_audio_url = "/uploads/fallback.mp3"
        
        return JSONResponse(
            status_code=500,
            content=ErrorResponse(
                is_error=True,
                error_message=fallback_text,
                audio_url=fallback_audio_url
            ).dict()
        )
