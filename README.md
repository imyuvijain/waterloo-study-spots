# Waterloo Lecture Halls

Find a free lecture hall or classroom at the University of Waterloo. Pick a time (or leave it on "Now") and the campus map shows how many rooms in each building have no class scheduled, how long each one stays free, and what's booked next.

**Live site:** [campus.yuvijain.com](https://campus.yuvijain.com/)

![Campus map with each building shaded by how many of its rooms are free](docs/screenshots/map.png)

## Features

- **Campus map.** Each building is shaded by the share of its rooms that are free and labelled with a count (e.g. `MC 28/28`).
- **Room details.** Open a building to see each room's estimated seat count, a photo, how long it stays free, the next class, and a timeline of the day.
- **Free rooms list.** Every free room on campus, with the longest free stretch first.
- **Any time.** Pick a day and time, or drag the time-of-day slider. You can also show only rooms that are free for 30 min, 1 h or 2 h or more.
- **Search.** Jump straight to a building or a room, e.g. `MC 2065`.
- **Extra map layers.** Libraries (open hours and how busy they are) and curated study spots.
- **Works on phones.**

| Building view | Free rooms list |
| --- | --- |
| ![Rooms in the Mathematics & Computer building, with photos and free-until times](docs/screenshots/building.png) | ![List of all free rooms at the chosen time](docs/screenshots/free-rooms.png) |

<p align="center"><img src="docs/screenshots/mobile.png" alt="The site on a phone" width="320"></p>

## How it works

"Free" means no class is scheduled in the room at that time. Bookings, events and exams aren't in the data, and rooms with no classes all term aren't listed. Seat counts marked "est." are the largest class timetabled in the room, not official capacities. This is an unofficial project and isn't affiliated with the University of Waterloo.

The site is static HTML, CSS and vanilla JavaScript with [Leaflet](https://leafletjs.com/) and OpenStreetMap tiles. There is no backend or build step. Python scripts turn the term's timetable into JSON files that the page loads.

```
scripts/   Python data pipeline (scrape, build JSON)
data/      Source data: schedule, buildings, libraries, study spots
web/       The site (deployed to GitHub Pages)
tests/     Python tests for the pipeline
```

## Running locally

```sh
python3 scripts/serve.py        # http://127.0.0.1:8000
```

## Rebuilding the data

```sh
python3 -I scripts/scrape_quest.py fetch --term 1269   # needs a signed-in Quest tab in Safari
python3 -I scripts/scrape_quest.py parse --term 1269
python3 -I scripts/scrape_quest.py merge --term 1269
python3 scripts/build_site_data.py --term 1269          # -> web/data/rooms.json
python3 -I scripts/build_room_sizes.py --term 1269      # -> web/data/room_sizes.json
python3 scripts/build_layer_data.py                     # libraries + study spots
```

See [`data/SOURCES.md`](data/SOURCES.md) for where each piece of data comes from.

## Tests

```sh
node --test web/js/          # availability, capacity, libraries, study spots
python3 -m unittest discover -s tests   # data pipeline
```

## Deployment

Every push to `main` deploys `web/` to GitHub Pages through `.github/workflows/pages.yml`.

---

Made by [Yuvi Jain](https://yuvijain.com).
