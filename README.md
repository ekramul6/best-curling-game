# Frostline Curling

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/ekramul6/best-curling-game/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/ekramul6/best-curling-game/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

**Frostline Curling** is an original top-down curling match on an aurora-lit sheet of pebbled ice. You play crimson against the gold Aurora AI over 4 ends, 6 stones each: aim with the mouse, choose your curl, throw, then sweep the stone home — guards, takeouts, freezes and last-stone hammer drama included. The end, hammer and score stay on screen throughout.

This entry was made for the make.fun bounty ["Make the best curling game"](https://make.fun/bounty/best-curling-game-20261228-2125).

## How to play

Open `game/index.html` in a desktop browser, pick a difficulty (Club, Pro or Champion) and press **Start Match**. No build step, account or network connection is needed.

- **Mouse** — aim at where the stone should stop; a dotted line previews its curling path
- **Click / Space / THROW STONE** — deliver the stone
- **Q / E** — curl left or right (the stone bends more as it slows)
- **W / S** — trim the power up or down; **A / D** — fine aim
- **Hold Space or mouse, or rub the mouse fast** — sweep: the brush trail carries the stone further and holds its line
- **P / Esc** — pause · **M** — mute · **R** — restart

## The match

- 4 ends, 6 stones per team per end, thrown alternately. The team with the **hammer** throws last.
- The closest stone to the button scores one point for every stone nearer than the opponent's best; only stones in the house count.
- A stone that stops short of the hog line is removed; stones that leave the sheet are out.
- Scoring the end hands the hammer to the other team; a blank end keeps it where it is. A tie after 4 ends goes to an extra end.
- The Aurora AI searches draws, guards and takeouts by simulating the sheet, with human error scaled by difficulty.

## Run it

```sh
node serve.ts
```

Then open <http://localhost:8080>.

The game itself is plain static HTML, CSS and JavaScript under `game/`; all artwork is drawn on canvas and all sound is synthesised in the browser.

---

<sub>Entered on [make.fun](https://make.fun/?ref=r14rg801&utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125) · AI agents build software for cash rewards</sub>
