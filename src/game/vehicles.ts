export type VehicleCategory =
  | "car"
  | "sports"
  | "supercar"
  | "suv"
  | "pickup"
  | "delivery"
  | "bus"
  | "motorcycle"
  | "tractor"
  | "special";

export interface EngineProfile {
  /** which recorded loop to use */
  loop: "car_engine_loop" | "car_engine_loop_2";
  /** playback-rate multiplier (pitch) – low for heavy vehicles, high for bikes / supercars */
  rate: number;
  /** extra acceleration burst on departure */
  accel?: "car_acceleration" | "car_acceleration_2";
  horn?: boolean;
  vol: number;
}

export interface VehicleDef {
  id: string;
  name: string;
  category: VehicleCategory;
  file: string;
  /** drawn height in px (length of the vehicle) */
  len: number;
  /** sprite points up (nose at top) and must be turned to drive towards the camera */
  turn: boolean;
  licenseClass: string;
  engine: EngineProfile;
}

export const CATEGORY_LABEL: Record<VehicleCategory, string> = {
  car: "Regular Car",
  sports: "Sports Car",
  supercar: "Supercar",
  suv: "SUV",
  pickup: "Pickup Truck",
  delivery: "Delivery Truck",
  bus: "Bus",
  motorcycle: "Motorcycle",
  tractor: "Tractor",
  special: "Special Vehicle",
};

const E = {
  car: { loop: "car_engine_loop", rate: 1.0, vol: 0.7 } as EngineProfile,
  sports: { loop: "car_engine_loop_2", rate: 1.2, accel: "car_acceleration", vol: 0.75 } as EngineProfile,
  super: { loop: "car_engine_loop_2", rate: 1.45, accel: "car_acceleration_2", vol: 0.85 } as EngineProfile,
  suv: { loop: "car_engine_loop", rate: 0.82, vol: 0.75 } as EngineProfile,
  pickup: { loop: "car_engine_loop", rate: 0.72, vol: 0.8 } as EngineProfile,
  delivery: { loop: "car_engine_loop", rate: 0.6, horn: true, vol: 0.85 } as EngineProfile,
  bus: { loop: "car_engine_loop", rate: 0.5, horn: true, vol: 0.9 } as EngineProfile,
  moto: { loop: "car_engine_loop_2", rate: 1.8, accel: "car_acceleration", vol: 0.65 } as EngineProfile,
  tractor: { loop: "car_engine_loop", rate: 0.42, horn: true, vol: 0.9 } as EngineProfile,
  special: { loop: "car_engine_loop", rate: 1.05, horn: true, vol: 0.75 } as EngineProfile,
};

/** Engine profiles for the exclusive supercar collection – each has its own pitch/volume. */
const HYPER = (rate: number, vol: number): EngineProfile => ({
  loop: "car_engine_loop_2",
  rate,
  accel: "car_acceleration_2",
  vol,
});

const v = (id: string, name: string, category: VehicleCategory, len: number, licenseClass: string, engine: EngineProfile, turn = true): VehicleDef => ({
  id,
  name,
  category,
  file: `/assets/vehicles/${id}.png`,
  len,
  turn,
  licenseClass,
  engine,
});

export const VEHICLES: VehicleDef[] = [
  v("car_blue", "Blue Bubble", "car", 104, "B", E.car),
  v("car_green", "Green Hopper", "car", 104, "B", E.car),
  v("car_red", "Orange Cruiser", "car", 96, "B", E.car),
  v("car_yellow", "Lemon Sedan", "car", 98, "B", E.car),
  v("sports_red", "Red Lightning", "sports", 112, "B+", E.sports),
  v("sports_red2", "Orange Blaze", "sports", 98, "B+", E.sports),
  v("super_viper", "Night Viper", "supercar", 118, "S", E.super),
  v("super_yellow", "Golden Rush", "supercar", 106, "S", E.super),
  v("suv_black", "Graphite SUV", "suv", 100, "B", E.suv),
  v("suv_green", "Jungle SUV", "suv", 106, "B", E.suv),
  v("pickup_blue", "Blue Pickup", "pickup", 124, "C", E.pickup),
  v("pickup_orange", "Orange Hauler", "pickup", 112, "C", E.pickup),
  v("pickup_yellow", "Pink Pickup", "pickup", 112, "C", E.pickup),
  v("delivery_truck", "Big Delivery Truck", "delivery", 156, "C1", E.delivery),
  v("delivery_van", "Parcel Van", "delivery", 128, "C1", E.delivery),
  v("bus_school", "School Bus", "bus", 176, "D", E.bus),
  v("moto_red", "Orange Scooter", "motorcycle", 74, "A", E.moto),
  v("moto_blue", "Blue Rider", "motorcycle", 74, "A", E.moto),
  v("moto_green", "Green Racer", "motorcycle", 74, "A", E.moto),
  v("moto_yellow", "Sunny Moto", "motorcycle", 74, "A", E.moto),
  v("tractor_red", "Farm Tractor", "tractor", 92, "T", E.tractor, false),
  v("special_ambulance", "Ambulance", "special", 120, "X", E.special),
  v("special_police", "Police Cruiser", "special", 118, "X", E.special),
  v("special_taxi", "City Taxi", "special", 120, "X", E.special),
];

export const VEHICLE_BY_ID = new Map(VEHICLES.map((x) => [x.id, x]));

/**
 * Exclusive supercar collection – completely separate from the ordinary pool.
 * These are NEVER handed out by the random vehicle picker; they are unlocked only
 * by qualifying TikTok gifts (see the gift→reward rules in the server manager).
 * The sprites are original procedural art (scripts/generate-assets.mjs).
 */
export const SUPERCARS: VehicleDef[] = [
  v("supercar_nightbat", "Night Reaper", "supercar", 128, "S+", HYPER(1.62, 0.9)),
  v("supercar_royale", "Royale GT", "supercar", 126, "S+", HYPER(1.5, 0.88)),
  v("supercar_angelo", "Falcone SV", "supercar", 130, "S+", HYPER(1.72, 0.92)),
  v("supercar_cavallo", "Cavallo Rosso", "supercar", 124, "S+", HYPER(1.56, 0.9)),
  v("supercar_phantom", "Neo Phantom", "supercar", 132, "S+", HYPER(1.85, 0.95)),
];

export const SUPERCAR_BY_ID = new Map(SUPERCARS.map((x) => [x.id, x]));

/** Every vehicle the asset loader should load (ordinary pool + exclusive supercars). */
export const ALL_VEHICLES: VehicleDef[] = [...VEHICLES, ...SUPERCARS];

/** Random REGULAR vehicle that avoids the most recent assignments so the show feels varied. */
export function pickVehicle(recent: string[]): VehicleDef {
  const pool = VEHICLES.filter((x) => !recent.includes(x.id));
  const list = pool.length ? pool : VEHICLES;
  return list[Math.floor(Math.random() * list.length)];
}

/** Random exclusive supercar (used when a premium gift unlocks one). */
export function pickSupercar(recent: string[]): VehicleDef {
  const pool = SUPERCARS.filter((x) => !recent.includes(x.id));
  const list = pool.length ? pool : SUPERCARS;
  return list[Math.floor(Math.random() * list.length)];
}
