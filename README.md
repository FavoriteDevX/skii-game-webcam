# Full Lean

A snowboard game you play with your whole body. The webcam tracks you, and the rider on screen copies you in real time. Switch to summer and the mountain becomes a road, the snowboard a skateboard, and the rider a big shirtless man whose belly and chest wobble with every bump.

![Snowboarding down Pine Valley between snowy firs](docs/screenshots/pine-valley.jpg)

![Skateboarding down Jacaranda Valley in summer](docs/screenshots/jacaranda-valley.jpg)

## Play

Play online: **https://favoritedevx.github.io/skii-game-webcam/**

Or run it yourself:

```bash
npm install
npm run dev
```

Open the address it prints and choose **Turn on the camera**. Stand about two metres back, with head to hips in the picture, and hold still for two seconds. After that you never need the mouse: raise a hand to point, and hold it over a button to press it.

| Move | On the board | In the air |
| --- | --- | --- |
| Lean left or right | Carve | Spin |
| Crouch | Tuck for speed | Frontflip |
| Hop | Jump | |
| Both hands up | Boost, when the bar is full | Backflip |
| One hand up | | Method or Indy grab |
| Arms wide | | Eagle |
| Step out of the picture | Pause | |

Sitting down works too: if your hips are out of the picture, the game steers from shoulders and head. Settings has a low-impact jump, sensitivity and reduced motion. There is also a keyboard fallback: arrows, Space, Q and E.

## What is in it

Eight runs (training, freeride, slalom, slopestyle, a three-rival race, an avalanche, a champion duel and an endless mode), each in winter and summer. Three goals per run, combos and tricks, rails, power-ups, ghosts of your best run, six boards, five outfits and twelve achievements. Progress is kept in the browser.

## Screenshots

| Winter | Summer and night |
| --- | --- |
| ![Slalom gates at golden hour](docs/screenshots/sunset-slalom.jpg) Sunset Slalom | ![Racing a rival through a red rock canyon](docs/screenshots/canyon-cross.jpg) Canyon Cross |
| ![Landing a jump between blue ice walls](docs/screenshots/glacier-cross.jpg) Glacier Cross | ![Grinding a rail under floodlights](docs/screenshots/neon-park.jpg) Neon Park |
| ![Main menu with the snowboarder](docs/screenshots/menu.jpg) Menu | ![Garage with the summer skater](docs/screenshots/garage.jpg) Garage |

All pictures are captured from the running game.

## Build and host

```bash
npm run build
```

`dist/` is a static site that can live in any folder. Browsers only allow the camera on `https://` or `localhost`. The first visit downloads roughly 25 MB. Playing needs WebGL 2; the game lowers its resolution when the graphics card cannot keep up.

Every push to `main` is tested, built and published to GitHub Pages by `.github/workflows/pages.yml`.

`npm test` checks that every run can be finished and that body movements are read correctly. `?demo=pine&season=summer` lets the computer play a run.

## Privacy

Pose tracking (MediaPipe) runs inside the browser and no picture leaves it. The library normally reports usage statistics to Google; the game blocks that request.

## Artwork

See [CREDITS.md](CREDITS.md). The packed files in `public/art` are committed; the scripts that made them are in `scripts/assets`.
