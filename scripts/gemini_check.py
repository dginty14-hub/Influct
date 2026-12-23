"""One small Interactions API call, to confirm the Gemini setup works."""
import os
import sys

from google import genai

MODEL = "gemini-helium"

# In a cloud session with a saved network secret, any non-empty value works:
# the real key is added to the request on its way out.
if not os.environ.get("GEMINI_API_KEY"):
    sys.exit("Set GEMINI_API_KEY first. Create a key at https://aistudio.google.com/apikey")

try:
    client = genai.Client()
    interaction = client.interactions.create(
        model=MODEL, input="Explain how AI works in a few words"
    )
except Exception as exc:
    sys.exit(f"Gemini call failed: {type(exc).__name__}: {str(exc)[:400]}")
print(interaction.output_text)
