# Toronto Live 3D

A 3D map of Toronto with every in-service TTC bus and streetcar moving live along its route.

## Run

    npm install
    npm run dev       # development, http://localhost:5180
    npm run build && npm start   # production, set PORT to change the port
    npm test

`GET /api/health` answers 200 while the TTC feed is fresh and 503 when it is over 3 minutes old.
The server needs Node 22 or newer and must stay running (it keeps one connection open per visitor).

## Keep the schedule current

The TTC replaces its schedule every few weeks and trip numbers change with it. `/api/health` reports
`scheduleValidUntil`. Before that date run:

    npm run data:transit

then rebuild and restart. If it lapses the map keeps working, but vehicles are matched to routes by
position only, and destinations and next-stop predictions disappear.
`npm run data` rebuilds everything, including buildings (about 2 GB of temporary disk space).

## How positions work

The TTC publishes positions about every 31 seconds, and they are already about 28 seconds old by then, so no
source shows a vehicle's exact position this instant. The map estimates it: each vehicle is moved on from
its last report using the planned pace of its own trip (which varies by hour and day), how fast vehicles
have just been moving on the same street, its own recent progress, and the TTC's arrival estimates.
Corrections learned from recordings then adjust for each situation, such as being held up away from a stop. When the next report shows the
estimate was off, the vehicle speeds up or waits until it agrees; if it was far off, it fades to the right place.

Checked against a half-hour recording it had not learned from (evening of Dec 23, 2026; 174,000 comparisons),
vehicles were drawn a median of 71 m from their real position. The earlier delayed playback measured 194 m on a
separate 9-minute recording the same evening.
Rush hour and weekends have not been measured. The traffic figures start empty and build up while the server runs.

Vehicles more than 45 m from
their route line (detours) are drawn at their raw GPS position. Vehicles without a trip are hidden.

## Background recorder (macOS)

Records every TTC update, and each night after 3 am learns from the recordings. The new corrections are tested on
hours they did not learn from and only replace the current ones if they are better; a running map picks them up by itself.

    npm run recorder -- start     # run in the background, now and at every login
    npm run recorder -- status    # or open http://localhost:5181
    npm run recorder -- pause     # and: resume
    npm run recorder -- stop      # end it and remove it from login; recordings are kept

While recording it keeps the Mac from sleeping, only when plugged in. Closing the lid still leaves a gap. It uses about
140 MB a day in `data/recordings` (not in git) and removes the oldest beyond 5 GB. Recordings belong to one TTC
schedule, so learning starts afresh after `npm run data:transit`; the corrections already learned stay in use.

## Data and licences

| Data | Source | Licence |
|---|---|---|
| Live vehicles, schedule | TTC | Open Government Licence – Toronto |
| Buildings: 3D Massing 2026 | City of Toronto | Open Government Licence – Toronto |
| Street trees | City of Toronto | No licence stated on its dataset page |
| Streets, water, parks, tram tracks | OpenStreetMap via OpenFreeMap | ODbL, attribution required |

The attribution line on the map is required by these licences. This project is not affiliated with or
endorsed by the TTC, and uses no TTC logo.

## Known limits

- The ground is flat: ravines, bridges and tunnels are not modelled. Vehicles in tunnels appear at street level.
- Building shapes are surveyed; facade colours and windows are generated, not photographed.
- Trees are City-owned street trees only, so parks and private yards look emptier than in life.
