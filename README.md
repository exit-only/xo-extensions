# xo extensions

Ableton extensions that are useful to me. I'm testing this mainly on my own material so use at your own risk!


## Split at Warp Markers
Takes a clip in the Arrangement view and splits it into individual clips at each warp marker.

## Split at Grid 
Takes a clip in the Arrangement view and splits it into individual clips at each grid line. The minimum 
size for the grid is 16th notes due to a restriction on how small a clip new clip can be via the API.
 

## Get Started

An Ableton Live extension built with `@ableton-extensions/sdk`.
Learn about building extensions: https://ableton.github.io/extensions-sdk/

## Setup

The path to Ableton Live's Extension Host module is stored in `.env` as
`EXTENSION_HOST_PATH`. The generator filled this in for you; edit it if your
install moves.

## Scripts

```sh
npm start                  # build + run in Live's Extension Host
npm run build              # production bundle of src/extension.ts
npm run build:dev          # dev bundle (sourcemaps, not minified)
npm run package            # build for production + create a .ablx archive
```

## Debug logging

To enable verbose troubleshooting logs for the split commands, run with:

```sh
XO_DEBUG_WARP_SPLIT=1 npm start
```

