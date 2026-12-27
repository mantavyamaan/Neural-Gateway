import json
from app.core.embedding_parser import parse_prompt_to_semantic_struct

prompt = "generate an image of me playing soccer"

print("Calling the parser...")
try:
    res = parse_prompt_to_semantic_struct(prompt)
    print("Parsed Result:")
    print(json.dumps(res.__dict__, indent=2))
except Exception as e:
    print("Error:", e)
