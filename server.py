import json
import os
import time
from pathlib import Path

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from openai import OpenAI, OpenAIError
from pydantic import BaseModel

ROOT = Path(__file__).parent
DESKS_FILE = ROOT / "desks.json"
load_dotenv(ROOT / ".env")
MODEL = os.getenv("NEBIUS_MODEL") or "nvidia/Nemotron-3.5-Super-VL"
BASE_URL = os.getenv("NEBIUS_BASE_URL") or "https://api.tokenfactory.nebius.com/v1/"

FIND = """Find every seat where a student could work in this photo of a study room.
Return one box per seat, not per table. If several chairs share a table, give each chair its own box,
reaching from the chair to the middle of the table, so it includes both the chair and the tabletop where
that student's things would go. A box around only the chair is wrong. A single desk with one chair is one seat.
If a desk has no visible chair, still return one box for it. Boxes should overlap as little as possible.
Reply with JSON only: {"desks": [{"box": [left, top, right, bottom], "sure": true}]}
Coordinates go from 0 to 1000 across the width and height of the photo.
Set "sure" to false if you are not certain it is a seat."""

CHECK = """This photo of a study room has numbered boxes drawn on it, one per seat. Several seats may share a table.
Judge each box separately. A seat is taken if a person is sitting in it, or if belongings such as a bag,
laptop or books are on its chair or its part of the table. Someone in one box does not make the box next to it taken.
If a person or item crosses two boxes, count only the box that holds most of it.
For every box, write what is in it, then decide. An empty chair and bare tabletop mean "free".
Reply with JSON only, with one entry per box: {"seats": [{"number": 1, "sees": "backpack on chair", "taken": true}, {"number": 2, "sees": "nothing", "taken": false}]}"""


class Desk(BaseModel):
    number: int
    box: tuple[float, float, float, float]  # left, top, right, bottom, from 0 to 1
    sure: bool = True


class Photo(BaseModel):
    image: str  # data URL; kept in memory only for the length of the request


def sample_room(number, floor, cols, total, free):
    return {"id": f"room-{number}", "name": f"Room {number}", "floor": floor, "sample": True,
            "rows": [["free" if n in free else "taken" for n in range(start, start + cols)]
                     for start in range(1, total + 1, cols)]}


SAMPLE_ROOMS = [
    sample_room(2, 1, 6, 24, {3, 9, 10, 17, 22}),
    sample_room(3, 1, 8, 48, {2, 5, 11, 12, 19, 24, 30, 31, 38, 44, 47}),
    sample_room(4, 2, 6, 24, set()),
    sample_room(5, 2, 4, 16, {6, 7, 13}),
    sample_room(6, 2, 8, 48, {1, 4, 6, 9, 13, 14, 18, 21, 22, 27, 29, 33, 36, 37, 40, 45, 48}),
]

desks = [Desk(**d) for d in json.loads(DESKS_FILE.read_text())] if DESKS_FILE.exists() else []
status = {}  # desk number -> "free" or "taken"
empty_checks = {}  # desk number -> how many checks in a row found it empty
last_check = 0.0

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def laptop_only(request: Request):
    """Phones arrive through a tunnel that also connects from localhost, so check the address they asked for."""
    if request.url.hostname not in ("localhost", "127.0.0.1") or "x-forwarded-for" in request.headers:
        raise HTTPException(403, "Open this on the laptop running Seatrack.")


def in_rows(items):
    """Group desks into rows, back of the room first, each row left to right."""
    rows = []
    for desk in sorted(items, key=lambda d: d.box[1] + d.box[3]):
        middle = (desk.box[1] + desk.box[3]) / 2
        if rows and middle < rows[-1][0].box[3] - 0.25 * (rows[-1][0].box[3] - rows[-1][0].box[1]):
            rows[-1].append(desk)
        else:
            rows.append([desk])
    return [sorted(row, key=lambda d: d.box[0]) for row in rows]


def ask(prompt, photo, think):
    key = os.getenv("NEBIUS_API_KEY")
    if not key:
        raise HTTPException(503, "Add NEBIUS_API_KEY to the .env file, then restart the server.")
    try:
        reply = OpenAI(base_url=BASE_URL, api_key=key, timeout=60, max_retries=1).chat.completions.create(
            model=MODEL,
            temperature=0,
            response_format={"type": "json_object"},
            # Thinking places the boxes better but takes 10 seconds or more, too slow for the repeated checks.
            extra_body={} if think else {"reasoning_effort": "none"},
            messages=[{"role": "user", "content": [
                {"type": "text", "text": prompt},
                {"type": "image_url", "image_url": {"url": photo.image}},
            ]}],
        )
        text = reply.choices[0].message.content or ""
        return json.loads(text[text.index("{"):text.rindex("}") + 1])
    except OpenAIError as e:
        print("Nebius error:", e)
        raise HTTPException(502, "Nebius did not answer. Check the key, the model name and the internet connection.")
    except (ValueError, IndexError):
        raise HTTPException(502, "The model gave an answer that could not be read. Try again.")


@app.get("/api/state")
def state():
    fresh = time.time() - last_check < 60
    live = {"id": "room-1", "name": "Room 1", "floor": 1, "sample": False,
            "rows": [[status.get(d.number, "unknown") if fresh else "unknown" for d in row] for row in in_rows(desks)]}
    return [live, *SAMPLE_ROOMS]


@app.get("/api/desks", dependencies=[Depends(laptop_only)])
def get_desks():
    return desks


@app.post("/api/find", dependencies=[Depends(laptop_only)])
def find(photo: Photo):
    found = []
    try:
        for item in ask(FIND, photo, think=True)["desks"]:
            x1, y1, x2, y2 = (min(max(float(v) / 1000, 0), 1) for v in item["box"])
            if x2 > x1 and y2 > y1:
                found.append(Desk(number=0, box=(x1, y1, x2, y2), sure=item.get("sure") is not False))
    except (KeyError, TypeError, ValueError, AttributeError):
        raise HTTPException(502, "The model gave an answer that could not be read. Try again.")
    ordered = [d for row in in_rows(found) for d in row]
    return [d.model_copy(update={"number": i}) for i, d in enumerate(ordered, 1)]


@app.put("/api/desks", dependencies=[Depends(laptop_only)])
def save_desks(new: list[Desk]):
    global desks, last_check
    if len({d.number for d in new}) != len(new):
        raise HTTPException(422, "Two desks have the same number.")
    desks = new
    DESKS_FILE.write_text(json.dumps([d.model_dump() for d in new]))
    status.clear()
    empty_checks.clear()
    last_check = 0.0


@app.post("/api/check", dependencies=[Depends(laptop_only)])
def check(photo: Photo):
    """The photo already has the numbered desk boxes drawn on it by the camera page."""
    global last_check
    try:
        seats = {str(s["number"]): {"taken": s["taken"] is True, "sees": str(s.get("sees", ""))}
                 for s in ask(CHECK, photo, think=False)["seats"]}
    except (KeyError, TypeError):
        raise HTTPException(502, "The model gave an answer that could not be read. Try again.")
    for desk in desks:
        n = desk.number
        if str(n) not in seats:  # skipped by the model, so keep what we knew
            continue
        empty_checks[n] = 0 if seats[str(n)]["taken"] else empty_checks.get(n, 0) + 1
        # One mistaken answer should not send a student to a taken desk, so freeing a desk needs two in a row.
        if empty_checks[n] == 0:
            status[n] = "taken"
        elif empty_checks[n] >= 2 or n not in status:
            status[n] = "free"
    last_check = time.time()
    return seats  # this photo's answer, shown on the camera page; students see the steadier `status`


@app.get("/")
def index():
    return FileResponse(ROOT / "web" / "index.html")


@app.get("/setup")
def setup():
    return FileResponse(ROOT / "web" / "setup.html")


app.mount("/static", StaticFiles(directory=ROOT / "web"))
