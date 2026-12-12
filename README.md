# SeatTrack

Shows which study-room desks are free, and pings you when one opens.

A webcam page on your laptop sends a photo to a vision model on Nebius about every 5 seconds. The model says which desks are taken, and students see green or red desks. Photos are never saved by SeatTrack.

## Run it

```bash
python3 -m venv .venv
```
```bash
.venv/bin/pip install -r requirements.txt
```
```bash
cp .env.example .env
```

Create an API key at https://tokenfactory.nebius.com and put it in `.env`. Turn on **Zero Data Retention** on your Nebius profile page. It is off by default, and without it Nebius may keep the photos.

```bash
.venv/bin/uvicorn server:app --port 8000
```

1. Open http://localhost:8000/setup, allow the camera, find the desks and confirm them. Keep that page open.
2. Students use http://localhost:8000.

To let phones connect, install `cloudflared` and share the link this prints:

```bash
cloudflared tunnel --url http://localhost:8000
```

The camera controls only work on the laptop, not through the link.

## What is real

Room 1 is live. Rooms 2 to 6 and all forecasts are sample data, and the app says so.
