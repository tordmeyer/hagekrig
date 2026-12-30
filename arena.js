// Spawn points and pickups for the duel. Every point sits on a node of the navigation grid (checked by mpt/match/arena.test.mjs).
// [x, y, z, yaw]: metres, yaw 0 faces -z and positive turns left.
export const SPAWNS = [
  // basement
  [10.63, -2.7, -5.03, .26],     // corridor
  [4.63, -2.7, -1.27, -.26],     // living room
  [1.88, -2.7, -2.78, -1.57],    // east bedroom
  [13.38, -2.72, -10.02, 3.14],  // garage
  // main floor
  [2.13, 0, -3.28, -1.83],       // kitchen
  [9.63, 0, -2.53, .26],         // living room
  [1.13, -.09, -8.27, -1.05],    // entrance
  // loft
  [1.63, 2.69, -5.78, -2.09],    // bathroom
  [8.38, 2.69, -4.52, 1.9],     // main bedroom
  [10.13, 2.69, -2.53, 1.57],    // pink bedroom
  // terrace and garden
  [13.88, -.05, -1.77, .26],     // balcony
  [10.38, -.05, -15.77, 2.88],   // terrace
  [-.63, -.53, -15.02, -2.62],   // back garden
  [14.63, 1.98, -22.02, 2.36],   // upper garden
  [5.13, 1.98, -21.77, -2.62],   // by the greenhouse
  // driveway and road
  [1.88, -3.14, 3.22, -1.31],
  [15.13, -3.23, 4.47, .26],
  [7.63, -3.45, 8.48, -.52]
];
export const ITEMS = [
  { id: 0, kind: 'w', w: 1, x: 9.88, y: -2.71, z: -9.02 },    // workshop
  { id: 1, kind: 'w', w: 1, x: 7.13, y: -.21, z: -13.52 },    // back garden, below the terrace
  { id: 2, kind: 'w', w: 2, x: 5.88, y: 2.69, z: -2.03 },     // loft living room
  { id: 3, kind: 'w', w: 2, x: 10.62, y: -3.02, z: 1.48 },     // driveway
  { id: 4, kind: 'hp', x: 1.88, y: 0, z: -6.28 },             // laundry room
  { id: 5, kind: 'hp', x: 5.13, y: -2.7, z: -8.02 },          // basement bathroom
  { id: 6, kind: 'hp', x: 12.88, y: -.05, z: -13.02 },        // garden room
  { id: 7, kind: 'hp', x: 9.88, y: 1.98, z: -20.52 },         // upper garden
  { id: 8, kind: 'hp', x: 3.88, y: -3.45, z: 5.97 },          // road
  { id: 9, kind: 'ammo', x: 13.63, y: -2.72, z: -8.02 },      // garage
  { id: 10, kind: 'ammo', x: 2.38, y: 1.9, z: -19.52 },       // by the greenhouse
  { id: 11, kind: 'ammo', x: 8.88, y: 0, z: -5.53 },          // living room
  { id: 12, kind: 'ammo', x: 6.13, y: -2.7, z: -2.53 },       // basement living room
  { id: 13, kind: 'ammo', x: .88, y: -.53, z: -11.02 }        // back garden, by the entrance
];
