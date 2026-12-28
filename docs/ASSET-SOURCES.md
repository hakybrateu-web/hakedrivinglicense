# Asset sources — provenance of every restored file

The original 183 KB ZIP contained **none** of the 66 assets the code
references (see `REPAIR-AUDIT.md`). The ZIP did contain license files from
six upstream packs, which identified the original sources. All files below
were re-downloaded from those original packs (plus two CC0 OpenGameArt
packs whose files match game assets name-for-name) and copied/renamed into
`public/`. Nothing was drawn, painted or AI-generated for this repair.

Conversions applied (pictures only): transparent-padding trim, PNG
re-encode (Kenney palette PNGs → RGBA), tractor downscale to 380 px height
for web delivery, WAV→Ogg and a 2 s crossfade loop for the crowd ambience
(details per file below). Original code behaviour is unchanged: every game
asset path, vehicle id, size (`len`), orientation flag and SFX name is
exactly as in the original source.

Legend: **exact** = source filename (lower-cased) is the game filename ·
**semantic** = chosen from the same original pack by sound/role match ·
**matched** = chosen by id + in-game display name + artwork colour/type.

## Vehicles — `public/assets/vehicles/*.png` (24)

| Game file | Display name in game | Source pack | Source file | Confidence |
|---|---|---|---|---|
| car_blue.png | Blue Bubble | Kenney Racing Pack (CC0) | PNG/Cars/car_blue_1.png | exact id |
| car_green.png | Green Hopper | Kenney Racing Pack (CC0) | PNG/Cars/car_green_1.png | exact id |
| car_red.png | Orange Cruiser | Kenney Racing Pack (CC0) | PNG/Cars/car_red_1.png | exact id; Kenney's "red" car renders orange — hence the display name |
| car_yellow.png | Lemon Sedan | Kenney Racing Pack (CC0) | PNG/Cars/car_yellow_1.png | exact id |
| super_yellow.png | Golden Rush | Kenney Racing Pack (CC0) | PNG/Cars/car_yellow_3.png | matched (yellow variant, distinct body from car_yellow) |
| suv_black.png | Graphite SUV | Kenney Racing Pack (CC0) | PNG/Cars/car_black_2.png | matched (short/stubby black variant) |
| suv_green.png | Jungle SUV | Kenney Racing Pack (CC0) | PNG/Cars/car_green_2.png | matched (short/stubby green variant) |
| moto_red.png | Orange Scooter | Kenney Racing Pack (CC0) | PNG/Motorcycles/motorcycle_red.png | exact type/colour; renders orange |
| moto_blue.png | Blue Rider | Kenney Racing Pack (CC0) | PNG/Motorcycles/motorcycle_blue.png | exact |
| moto_green.png | Green Racer | Kenney Racing Pack (CC0) | PNG/Motorcycles/motorcycle_green.png | exact |
| moto_yellow.png | Sunny Moto | Kenney Racing Pack (CC0) | PNG/Motorcycles/motorcycle_yellow.png | exact |
| sports_red.png | Red Lightning | UnLuckY Studio top-down cars | Audi.png (red sports car) | matched |
| sports_red2.png | Orange Blaze | UnLuckY Studio top-down cars | Car.png (orange car) | matched |
| super_viper.png | Night Viper | UnLuckY Studio top-down cars | Black_viper.png | exact (Viper, black — hence "Night") |
| pickup_blue.png | Blue Pickup | UnLuckY Studio top-down cars | Mini_truck.png (blue pickup bed) | matched |
| delivery_truck.png | Big Delivery Truck | UnLuckY Studio top-down cars | truck.png (semi tractor unit) | matched |
| delivery_van.png | Parcel Van | UnLuckY Studio top-down cars | Mini_van.png | matched |
| special_ambulance.png | Ambulance | UnLuckY Studio top-down cars | Ambulance.png | exact |
| special_police.png | Police Cruiser | UnLuckY Studio top-down cars | Police.png | exact |
| special_taxi.png | City Taxi | UnLuckY Studio top-down cars | taxi.png (yellow) | exact |
| pickup_orange.png | Orange Hauler | Devil's Workshop 2D Car Pack | pickupTruck02/top_0000.png (top view) | matched (orange pickup) |
| pickup_yellow.png | Pink Pickup | Devil's Workshop 2D Car Pack | pickupTruck01/top_0000.png (top view) | matched — sprite is magenta/pink, hence display name differs from id |
| bus_school.png | School Bus | Devil's Workshop 2D Car Pack | bus/top_0000.png (top view, yellow) | matched |
| tractor_red.png | Farm Tractor | jcrown41 via OpenGameArt (CC0) | Tractor.png (front-view red tractor) | matched — engine keeps this one `turn=false` ("front-view tractor stays upright"); no tractor exists in the Kenney/UnLuckY/Devil's packs |

Trimming note: UnLuckY sprites sit on 256×256 canvases and Devil's top
views on larger canvases; transparent padding was cropped (alpha bbox)
so the game's aspect-ratio math sees the actual vehicle, as the original
files must have been prepared the same way (the game derives drawn width
from the image aspect ratio).

## Environment — `public/assets/env/*.png` (8, all Kenney Racing Pack, CC0)

| Game file | Source file | Notes |
|---|---|---|
| road_vertical.png | PNG/Tiles/Asphalt road/road_asphalt01.png | vertical straight, curbs both sides — matches scene.ts comment and its 128×128 tiling |
| grass.png | PNG/Tiles/Grass/land_grass01.png | loaded by scene.ts (currently unused by the renderer) |
| arrow_white.png | PNG/Objects/arrow_white.png | exact name; drawn rotated 180° ("EXIT" arrows) |
| cone_straight.png | PNG/Objects/cone_straight.png | exact name |
| tires_red.png | PNG/Objects/tires_red.png | exact name (loaded, currently unused by renderer) |
| barrel_red.png | PNG/Objects/barrel_red.png | exact name (loaded, currently unused) |
| tree_large.png | PNG/Objects/tree_large.png | exact name (loaded, currently unused) |
| tree_small.png | PNG/Objects/tree_small.png | exact name (loaded, currently unused) |

## Audio — `public/assets/audio/` (31 SFX + music + ambience)

### SFX `sfx/*.ogg`

Exact filename matches (lower-cased): all 9 `car_*` sounds from the
GGBotNet "Car Sound Effects Pack" (CC0, OpenGameArt); `cloth1/cloth2`
(Kenney RPG Audio); `click`←click_001, `toggle`←toggle_001,
`bong`←bong_001, `select`←select_001 (Kenney Interface Sounds).

| Game file | Source pack | Source file |
|---|---|---|
| step1–step4.ogg | Kenney RPG Audio | footstep00–03.ogg |
| cloth1.ogg / cloth2.ogg | Kenney RPG Audio | cloth1.ogg / cloth2.ogg |
| paper_flip.ogg / paper_flip2.ogg | Kenney RPG Audio | bookFlip1.ogg / bookFlip2.ogg |
| paper_slide.ogg / paper_slide2.ogg | Kenney Casino Audio | card-slide-1.ogg / card-slide-2.ogg |
| stamp.ogg | Kenney RPG Audio | chop.ogg (slam/thud at the stamp moment) |
| stamp2.ogg | Kenney Interface Sounds | drop_001.ogg (thud as the vehicle lands on the platform) |
| approve.ogg | Kenney Interface Sounds | confirmation_001.ogg |
| select.ogg | Kenney Interface Sounds | select_001.ogg |
| vehicle_pop.ogg | Kenney Interface Sounds | open_001.ogg |
| arrive.ogg | Kenney Interface Sounds | pluck_001.ogg |
| queue_move.ogg | Kenney Casino Audio | card-slide-3.ogg |
| desk_bell.ogg | Kenney Interface Sounds | glass_001.ogg (ding) |
| click.ogg | Kenney Interface Sounds | click_001.ogg |
| toggle.ogg | Kenney Interface Sounds | toggle_001.ogg |
| bong.ogg | Kenney Interface Sounds | bong_001.ogg |
| printer.ogg | Kenney Casino Audio | card-shuffle.ogg (3.06 s paper-feed noise ≈ print stage length at rate 1.25) |
| car_acceleration.ogg | GGBotNet car pack (CC0) | Car_Acceleration.ogg |
| car_acceleration_2.ogg | GGBotNet car pack (CC0) | Car_Acceleration_2.ogg |
| car_door_close.ogg | GGBotNet car pack (CC0) | Car_Door_Close.ogg |
| car_door_open.ogg | GGBotNet car pack (CC0) | Car_Door_Open.ogg |
| car_engine_loop.ogg | GGBotNet car pack (CC0) | Car_Engine_Loop.ogg |
| car_engine_loop_2.ogg | GGBotNet car pack (CC0) | Car_Engine_Loop_2.ogg |
| car_engine_start_up.ogg | GGBotNet car pack (CC0) | Car_Engine_Start_Up.ogg |
| car_engine_turning_off.ogg | GGBotNet car pack (CC0) | Car_Engine_Turning_Off.ogg |
| car_horn.ogg | GGBotNet car pack (CC0) | Car_Horn.ogg |

### Music and ambience

| Game file | Source | Treatment |
|---|---|---|
| music/happy_clappy_loop.ogg | "Happy Clappy Loop" by OwlishMedia, OpenGameArt (CC0) — HappyClappyLoop.wav, 17.4 s seamless loop by design | transcoded WAV→Ogg Vorbis (stereo, q5) |
| ambience/crowd.ogg | "Scifi City – Ambient Loop" by TinyWorlds, OpenGameArt (CC0) — busy_cyberworld.ogg, 29.3 s street/crowd ambience | resampled to 44.1 kHz mono, made seamlessly loopable with a 2 s equal-power crossfade (27.3 s loop), Ogg Vorbis q5 |

## Font — `public/fonts/LilitaOne-Regular.ttf`

"Lilita One" by Juan Montoreano, SIL Open Font License 1.1 (the OFL text
file was already in the ZIP). Full TTF taken from the Google Fonts
repository (`apache`-family `ofl/lilitaone/LilitaOne-Regular.ttf`,
28,092 bytes), referenced by the existing `@font-face` in
`src/app/globals.css`.

## License files in this project

`public/assets/licenses/` contains the six original license/readme files
from the ZIP (Devil's Workshop, Kenney ×4, UnLuckY Studio) **plus** four
added credit notes for the additionally restored CC0 sources:
`opengameart-car-sfx-CC0.txt`, `opengameart-tractor-CC0.txt`,
`opengameart-happy-clappy-loop-CC0.txt`,
`opengameart-busy-cyberworld-crowd-CC0.txt`. All restored assets are
CC0/public-domain or free-for-commercial-use per their upstream licenses.
