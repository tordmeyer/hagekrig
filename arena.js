// Spawn points and pickups for the duel. Every point sits on a node of the navigation grid.
// [x, y, z, yaw]: metres, yaw 0 faces -z and positive turns left.
export const SPAWNS = [
  [10.63, -2.7, -5.03, 0.26],   // corridor
  [4.63, -2.7, -1.27, -0.26],   // living room
  [2.13, -2.7, -2.78, -1.57],   // east bedroom
  [13.38, -2.71, -10.02, 3.14],   // garage
  [2.13, 0, -3.28, -1.83],   // kitchen
  [9.63, 0, -2.53, 0.26],   // living room
  [1.13, -0.09, -8.27, -1.05],   // entrance
  [1.88, 2.69, -5.78, -2.09],   // bathroom
  [8.38, 2.69, -4.53, 1.9],   // main bedroom
  [10.13, 2.69, -2.53, 1.57],   // pink bedroom
  [13.88, -0.05, -1.77, 0.26],   // balcony
  [10.38, -0.05, -15.77, 2.88],   // terrace
  [-0.37, -0.53, -15.02, -2.62],   // back garden
  [14.63, 1.99, -22.02, 2.36],   // upper garden
  [5.13, 1.97, -21.77, -2.62],   // by the greenhouse
  [1.88, -2.98, 3.22, -1.01],   // spawn
  [15.13, -3.21, 4.47, 0.26],   // spawn
  [7.63, -3.18, 8.48, -0.52],   // spawn
  [-0.12, -2.92, 13.98, -0.46],   // playground
  [-30.12, -2.68, 7.97, -1.51],   // road, west
  [27.88, -3.47, 7.97, 1.49],   // road, east
  [24.88, -0.37, -14.02, 2.33],   // east neighbour, back
  [-11.12, 0.4, -13.02, -2.47],   // west neighbour, back
  [0.88, -6.96, 33.97, -0.11],   // between the south houses
  [-18.12, -5.44, 30.23, -0.76],   // south-west yard
  [-27.12, 0.75, -17.02, -2.21],   // north-west lawn
  [21.88, -4.54, 30.98, 0.32],   // south-east yard
];
export const ITEMS = [
  { id: 0, kind: 'w', w: 1, x: 9.88, y: -2.71, z: -9.02 },
  { id: 1, kind: 'w', w: 1, x: 7.13, y: -0.21, z: -13.52 },
  { id: 2, kind: 'w', w: 2, x: 6.13, y: 2.69, z: -2.03 },
  { id: 3, kind: 'w', w: 2, x: 10.63, y: -3.02, z: 1.48 },
  { id: 4, kind: 'hp', x: 1.88, y: 0, z: -6.28 },
  { id: 5, kind: 'hp', x: 5.13, y: -2.7, z: -8.02 },
  { id: 6, kind: 'hp', x: 12.88, y: -0.05, z: -13.02 },
  { id: 7, kind: 'hp', x: 9.88, y: 1.98, z: -20.52 },
  { id: 8, kind: 'hp', x: 3.88, y: -3.13, z: 5.97 },
  { id: 9, kind: 'ammo', x: 13.63, y: -2.71, z: -8.02 },
  { id: 10, kind: 'ammo', x: 2.38, y: 1.91, z: -19.52 },
  { id: 11, kind: 'ammo', x: 8.88, y: 0, z: -5.53 },
  { id: 12, kind: 'ammo', x: 6.13, y: -2.7, z: -2.53 },
  { id: 13, kind: 'ammo', x: 0.88, y: -0.53, z: -11.02 },
  { id: 14, kind: 'w', w: 2, x: 7.88, y: -3.1, z: 13.48 },
  { id: 15, kind: 'w', w: 1, x: -16.12, y: -4.39, z: 23.98 },
  { id: 16, kind: 'w', w: 1, x: 25.88, y: -0.36, z: -11.02 },
  { id: 17, kind: 'hp', x: -22.12, y: -2.7, z: 5.97 },
  { id: 18, kind: 'hp', x: 1.88, y: -4.87, z: 28.98 },
  { id: 19, kind: 'hp', x: 27.88, y: 1.36, z: -19.02 },
  { id: 20, kind: 'hp', x: -22.12, y: 0.89, z: -19.02 },
  { id: 21, kind: 'ammo', x: -9.12, y: -2.76, z: 14.48 },
  { id: 22, kind: 'ammo', x: 22.88, y: -4.18, z: 20.23 },
  { id: 23, kind: 'ammo', x: -34.12, y: -2.93, z: 9.98 },
  { id: 24, kind: 'ammo', x: 17.13, y: -3.2, z: -3.03 }
];
