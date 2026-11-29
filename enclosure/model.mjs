// KTM BLE odometer enclosure: parametric model (JSCAD v2).
// Shared by build.mjs (STL export) and the 3D viewer page.
// Coordinates: x along the box (board centre = 0), y across, z up.
// z = 0 is the base's inner floor. All dimensions in mm.
// Firmware is flashed over USB-C before the board goes in the box, so the
// enclosure has no USB opening.

export const DEFAULTS = {
  // ---- PCB, from index.circuit.tsx ----
  pcbW: 35, pcbH: 25, pcbT: 1.6,
  antennaTipX: 22.9,       // ESP32-C3-MINI-1 antenna overhangs the right edge by 5.4
  antennaHalfW: 6.6,
  edgeStrip: 1.2,          // copper/part-free clamp strip along the long edges
  j1X: -16.15, j1Y: [8.25, 5.95, 3.65, 1.35], // 12V, GND, CANL, CANH
  tallestPart: 3.26,       // USB-C receptacle; L1 is 3.2

  // ---- shell ----
  wall: 2.0, floor: 2.0, roof: 2.0, corner: 2.0,
  fit: 0.25,               // board-to-wall clearance
  underGap: 2.0,           // room for J1 solder tails under the board
  ceiling: 8.5,            // inner height above the floor
  split: 5.0,              // base/lid parting plane = cable centreline
  antennaGap: 10.0,        // air between antenna tip and the nearest plastic (end wall / hook tab)
  ledge: 1.0,              // board edge resting on the base ledge (inside the 1.2 strip)
  clampCrush: 0.1,         // lid ribs press the board edge by this much

  // ---- cable bay ----
  bayLen: 24,              // from inner end wall to board edge
  cableD: 4.0,             // 4-core 22 AWG
  cableY: -2.0,            // entry position across the box
  clampLen: 4.0,
  clampD: 3.8,             // jacket channel through the clamp block
  toothD: 3.3,             // two grip teeth bite 0.35 mm per side
  entryD: 4.3,
  riserZ: 3.0,             // bay floor so the cable sits on the parting plane
  pinD: 3.0,
  pinTop: 7.2,
  holdDownZ: 7.4,          // underside of the lid pad that keeps the cable on its path
  pinAX: -33.0,
  pinBX: -27.5,
  jacketEndX: -21.5,

  // ---- antenna-end retention ----
  // "hook": the lid's antenna end hooks into the base (battery-cover style),
  //         so that end has no screws, inserts or bosses.
  // "screws": four corner screws (rev A).
  retention: "hook",
  wallR: 4.0,              // antenna end wall, thickened to hide the hook pocket
  hookW: 14.0,             // tab width across the box
  tabT: 1.2,               // tab thickness; its inner face is flush with the wall
  tabClear: 0.2,
  tabBottom: 1.2,          // tab hangs down to here
  noseDepth: 0.9,          // how far the nose reaches into the pocket
  noseZ: [1.6, 2.8],
  noseGap: 0.15,           // pocket ceiling clearance above the nose
  crush: 0.3,              // two ridges on the nose crush 0.15 mm on first fit: no rattle

  // ---- M3 heat-set inserts in corner bosses (cable end) ----
  bossR: 4.0,
  bossInset: 3.0,          // boss centre from the two inner wall faces
  insertHoleD: 4.0,        // M3 x 5.7 x 4.6 OD insert
  insertDepth: 6.0,
  clearD: 3.4,
  headD: 6.0, headDepth: 3.0, // M3 socket head (5.5 x 3) sits flush

  // ---- mounting ----
  tieW: 5.5, tieDepth: 0.8, tieX: [-29.5, 2.0],
}

export function derive(P) {
  const D = { ...P }
  D.pcbBot = P.underGap
  D.pcbTop = P.underGap + P.pcbT
  D.boardL = -P.pcbW / 2
  D.boardR = P.pcbW / 2
  D.yIn = P.pcbH / 2 + P.fit
  D.xInL = D.boardL - P.bayLen
  D.xInR = P.antennaTipX + P.antennaGap
  D.xOutL = D.xInL - P.wall
  D.wallR = P.retention === "hook" ? P.wallR : P.wall
  D.xOutR = D.xInR + D.wallR
  D.yOut = D.yIn + P.wall
  D.zBot = -P.floor
  D.zTop = P.ceiling + P.roof
  D.cableZ = P.split
  D.cableR = P.cableD / 2
  const R = P.pinD / 2 + D.cableR // centreline wrap radius
  D.wrapR = R
  D.pinA = [P.pinAX, P.cableY + R]
  D.pinB = [P.pinBX, D.yIn - 0.2 - D.cableR - R]
  const bi = P.bossInset, by = D.yIn - bi
  D.bosses = [[D.xInL + bi, by], [D.xInL + bi, -by]]
  if (P.retention !== "hook") D.bosses.push([D.xInR - bi, by], [D.xInR - bi, -by])
  // hook geometry, x measured from the inner face of the antenna end wall
  D.noseRootX = D.xInR + P.tabT
  D.pocketTop = P.noseZ[1] + P.noseGap
  return D
}

export function buildParts(jscad, params = {}) {
  const P = derive({ ...DEFAULTS, ...params })
  const { cuboid, cylinder, roundedRectangle, polygon } = jscad.primitives
  const { union, subtract } = jscad.booleans
  const { translate, rotateX, rotateY, mirrorY } = jscad.transforms
  const { extrudeLinear } = jscad.extrusions

  const box = (x0, x1, y0, y1, z0, z1) =>
    cuboid({ size: [x1 - x0, y1 - y0, z1 - z0], center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2] })
  const zcyl = ([x, y], r, z0, z1, segments = 40) =>
    cylinder({ radius: r, height: z1 - z0, center: [x, y, (z0 + z1) / 2], segments })
  const xcyl = (y, z, r, x0, x1, segments = 40) =>
    translate([(x0 + x1) / 2, y, z], rotateY(Math.PI / 2, cylinder({ radius: r, height: x1 - x0, segments })))
  const both = (g) => [g, mirrorY(g)]
  const shell = (z0, z1) => {
    const L = P.xOutR - P.xOutL, W = 2 * P.yOut
    const rr = roundedRectangle({ size: [L, W], roundRadius: P.corner, segments: 24 })
    return translate([(P.xOutL + P.xOutR) / 2, 0, z0], extrudeLinear({ height: z1 - z0 }, rr))
  }
  // corner bosses are clipped to the cavity so they merge into the walls cleanly
  const bosses = (z0, z1) =>
    P.bosses.map((c) => zcyl(c, P.bossR, z0, z1))

  // Cable channel through the clamp block: plain bore with two grip teeth.
  const x0 = P.xInL, cl = P.clampLen
  const channel = xcyl(P.cableY, P.cableZ, P.clampD / 2, x0 - 0.01, x0 + cl + 0.01)
  const teeth = [0.3, 0.7].map((f) => {
    const xc = x0 + f * cl
    return subtract(
      xcyl(P.cableY, P.cableZ, P.clampD / 2 + 0.01, xc - 0.3, xc + 0.3),
      xcyl(P.cableY, P.cableZ, P.toothD / 2, xc - 0.31, xc + 0.31),
    )
  })
  const entry = xcyl(P.cableY, P.cableZ, P.entryD / 2, P.xOutL - 0.1, P.xInL + 0.01)
  const ties = (z0, z1) => P.tieX.map((x) => box(x - P.tieW / 2, x + P.tieW / 2, -P.yOut - 5, P.yOut + 5, z0, z1))
  // Hook: base gets a slot + pocket in the end wall, lid gets a tab with a nose.
  const hw = P.hookW / 2, hy = hw + P.tabClear
  const hookSlot = [
    box(P.xInR - 0.01, P.noseRootX + P.tabClear, -hy, hy, P.tabBottom - P.tabClear, P.split + 0.1),
    box(P.xInR, P.noseRootX + P.noseDepth + P.tabClear, -hy, hy, P.noseZ[0] - 0.3, P.pocketTop),
  ]
  const nose = () => {
    const [z0, z1] = P.noseZ, d = P.noseDepth
    // side profile in x/z: flat top carries the load, chamfered bottom tip leads in
    const prof = polygon({ points: [[0, z0], [d * 0.35, z0], [d, z0 + 0.55], [d, z1], [0, z1]] })
    const body = translate([P.noseRootX - 0.01, hw, 0], rotateX(Math.PI / 2, extrudeLinear({ height: P.hookW }, prof)))
    const ridges = [-hw / 2, hw / 2].map((y) =>
      box(P.noseRootX + 0.15, P.noseRootX + 0.55, y - 1.5, y + 1.5, z1 - 0.01, z1 + P.crush))
    return union(body, ...ridges)
  }
  const hookTab = () => union(box(P.xInR, P.noseRootX, -hw, hw, P.tabBottom, P.split + 0.01), nose())
  const above = (z) => box(-1e3, 1e3, -1e3, 1e3, z, 1e3)
  const below = (z) => box(-1e3, 1e3, -1e3, 1e3, -1e3, z)

  // ---------------- BASE ----------------
  let base = subtract(shell(P.zBot, P.split), box(P.xInL, P.xInR, -P.yIn, P.yIn, 0, P.split + 1))
  base = union(
    base,
    ...bosses(0, P.split),
    // ledges the board rests on (inside the copper-free strips)
    ...both(box(P.boardL, P.boardR, P.yIn - P.fit - P.ledge, P.yIn, 0, P.pcbBot)),
    // end stops at the four board corners (inside the strips)
    ...both(box(P.boardR + P.fit, P.boardR + P.fit + 1, P.yIn - 1.45, P.yIn, 0, P.split)),
    ...both(box(P.boardL - P.fit - 1, P.boardL - P.fit, P.yIn - 1.45, P.yIn, 0, P.split)),
    // cable bay floor riser
    box(P.xInL, P.jacketEndX + 2.5, -P.yIn, P.yIn, 0, P.riserZ),
    // clamp block (lower half)
    box(P.xInL, P.xInL + cl, -P.yIn, P.yIn, 0, P.split),
    // strain-relief pins
    zcyl(P.pinA, P.pinD / 2, P.riserZ - 0.01, P.pinTop),
    zcyl(P.pinB, P.pinD / 2, P.riserZ - 0.01, P.pinTop),
  )
  base = subtract(
    base, channel, entry,
    ...(P.retention === "hook" ? hookSlot : []),
    ...P.bosses.map((c) => zcyl(c, P.insertHoleD / 2, P.split - P.insertDepth, P.split + 0.1, 32)),
    ...ties(P.zBot - 1, P.zBot + P.tieDepth),
  )
  base = union(base, ...teeth.map((t) => subtract(t, above(P.split))))

  // ---------------- LID ----------------
  let lid = subtract(shell(P.split, P.zTop), box(P.xInL, P.xInR, -P.yIn, P.yIn, P.split - 1, P.ceiling))
  lid = union(
    lid,
    ...bosses(P.split, P.ceiling),
    // clamping ribs: press the board's long edges onto the ledges
    ...both(box(P.boardL, P.boardR, P.yIn - P.fit - P.ledge, P.yIn - 0.15, P.pcbTop - P.clampCrush, P.ceiling)),
    box(P.xInL, P.xInL + cl, -P.yIn, P.yIn, P.split, P.ceiling),
    box(P.xInL + cl, P.jacketEndX + 2.0, -P.yIn, P.yIn, P.holdDownZ, P.ceiling),
    ...(P.retention === "hook" ? [hookTab()] : []),
  )
  lid = subtract(
    lid, channel, entry,
    ...P.bosses.map((c) => zcyl(c, P.clearD / 2, P.split - 0.1, P.zTop + 0.1, 32)),
    ...P.bosses.map((c) => zcyl(c, P.headD / 2, P.zTop - P.headDepth, P.zTop + 0.1, 40)),
    ...ties(P.zTop - P.tieDepth, P.zTop + 1),
  )
  lid = union(lid, ...teeth.map((t) => subtract(t, below(P.split))))

  return { P, base, lid }
}

// Cable centreline in the bay (xy, at z = cableZ): straight entry under pin A,
// wrap around A, internal tangent to B, wrap over B, then down to the jacket end.
export function cablePath(P, step = 0.5) {
  const R = P.wrapR, A = P.pinA, B = P.pinB
  const pts = []
  const line = (p, q) => {
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step))
    for (let i = 0; i < n; i++) pts.push([p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n])
  }
  const arc = (C, a0, a1) => {
    const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) * R / step))
    for (let i = 0; i < n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([C[0] + R * Math.cos(a), C[1] + R * Math.sin(a)]) }
  }
  const M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]
  const dAM = Math.hypot(M[0] - A[0], M[1] - A[1])
  const aAM = Math.atan2(M[1] - A[1], M[0] - A[0])
  const tA = aAM - Math.acos(R / dAM)           // tangent point angle on A (lower right)
  const tB = tA + Math.PI                        // symmetric point on B (upper left)
  const E = [P.jacketEndX, (P.j1Y[0] + P.j1Y[3]) / 2 + 1.2]
  const dBE = Math.hypot(E[0] - B[0], E[1] - B[1])
  const aBE = Math.atan2(E[1] - B[1], E[0] - B[0])
  const eB = aBE + Math.acos(R / dBE)            // clockwise wrap ends here
  line([P.xOutL - 8, P.cableY], [A[0], A[1] - R])
  arc(A, -Math.PI / 2, tA)
  line([A[0] + R * Math.cos(tA), A[1] + R * Math.sin(tA)], [B[0] + R * Math.cos(tB), B[1] + R * Math.sin(tB)])
  arc(B, tB, eB)
  line([B[0] + R * Math.cos(eB), B[1] + R * Math.sin(eB)], E)
  pts.push(E)
  return { pts, E, wrapA: tA + Math.PI / 2, wrapB: tB - eB }
}
