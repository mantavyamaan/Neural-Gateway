"""
Neural Gateway dashboard, opened with Streamlit.

The screen itself is a web page that the FastAPI service serves at /ui
(app/static). This file shows that page in the whole window, so
`streamlit run frontend.py` keeps working next to the API. With the API
running you can also open http://127.0.0.1:8000/ui directly.
"""

import os

import requests
import streamlit as st
import streamlit.components.v1 as components
from dotenv import load_dotenv

load_dotenv()

API_URL = os.getenv("NEURAL_GATEWAY_API_URL", "http://127.0.0.1:8000").rstrip("/")

st.set_page_config(page_title="Neural Gateway", page_icon="⚡", layout="wide", initial_sidebar_state="collapsed")

st.markdown(
    """
    <style>
    header, footer, #MainMenu, [data-testid="stToolbar"], [data-testid="stDecoration"], [data-testid="stSidebar"] { display: none !important; }
    .stApp { background: #030305; color: #f2f3f7; }
    .block-container { padding: 0 !important; max-width: none !important; }
    iframe { position: fixed; inset: 0; width: 100vw !important; height: 100vh !important; border: 0; }
    .waiting { max-width: 34em; margin: 18vh auto 0; padding: 0 20px; font: 400 1.05rem/1.6 system-ui, sans-serif; color: #c3c5d0; }
    .waiting h1 { font-size: 1.9rem; letter-spacing: -0.03em; color: #fff; padding: 0 0 10px; }
    </style>
    """,
    unsafe_allow_html=True,
)


def api_is_up() -> bool:
    try:
        return requests.get(f"{API_URL}/health", timeout=3).status_code == 200
    except requests.RequestException:
        return False


@st.fragment(run_every=3)
def wait_for_api() -> None:
    if api_is_up():
        st.rerun()


if api_is_up():
    components.iframe(f"{API_URL}/ui/", height=900, scrolling=True)
else:
    st.markdown(
        f"""
        <div class="waiting">
            <h1>The gateway isn't answering yet</h1>
            This page opens by itself once the API runs at <code>{API_URL}</code>.
            Start it in another terminal with <code>uvicorn app.main:app --reload --port 8000</code>.
        </div>
        """,
        unsafe_allow_html=True,
    )
    wait_for_api()
