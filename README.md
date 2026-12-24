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

The TTC reports each vehicle roughly every 30 seconds. The map plays back 42 seconds behind the clock so
that movement is interpolated between two real reports instead of guessed. Vehicles more than 45 m from
their route line (detours) are drawn at their raw GPS position. Vehicles without a trip are hidden.

## Data and licences

| Data | Source | Licence |
|---|---|---|
| Live vehicles, schedule | TTC | Open Government Licence – Toronto |
| Buildings: 3D Massing 2026 | City of Toronto | Open Government Licence – Toronto |
| Street trees | City of Toronto | No licence stated on its dataset page: confirm before commercial launch |
| Streets, water, parks, tram tracks | OpenStreetMap via OpenFreeMap | ODbL, attribution required |

The attribution line on the map is required by these licences. This project is not affiliated with or
endorsed by the TTC, and uses no TTC logo.

## Known limits

- The ground is flat: ravines, bridges and tunnels are not modelled. Vehicles in tunnels appear at street level.
- Building shapes are surveyed; facade colours and windows are generated, not photographed.
- Trees are City-owned street trees only, so parks and private yards look emptier than in life.
