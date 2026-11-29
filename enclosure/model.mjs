// KTM BLE odometer enclosure, rev C: sealed tube + end cap (JSCAD v2).
// Shared by build.mjs (STL export) and the 3D viewer page.
//
// The body is one tube, closed at the antenna end, so the antenna end has no
// joint, no fasteners and no metal. The board slides in on rails that grip
// only its 1.2 mm copper-free edge strips. At the cable end a cap plugs into
// the tube; a printed TPU gasket on the plug seals radially against the bore,
// and two M3 countersunk screws come up through the tube floor (outboard of
// the gasket) into brass inserts in the plug. A separate tray carries the
// strain-relief pins and a zip-tie anchor and pushes the board onto its stops.
// The cable is sealed by adhesive-lined heat shrink over a spigot on the cap.
//
// Coordinates: x along the box (board centre = 0), y across, z up.
// z = 0 is the tube's inner floor. All dimensions in mm. Firmware is flashed
// over USB-C before the board goes in, so there is no USB opening.

export const DEFAULTS = {
  // ---- PCB, from index.circuit.tsx ----
  pcbW: 35, pcbH: 25, pcbT: 1.6,
  antennaTipX: 22.9,       // ESP32-C3-MINI-1 antenna overhangs the right edge by 5.4
  antennaHalfW: 6.6,
  edgeStrip: 1.2,          // copper/part-free strip along both long edges
  j1X: -16.25, j1Y: [10.01, 7.47, 4.93, 2.39], // 12V, GND, CANL, CANH (2.54 pitch, centre y 6.2)
  tallestPart: 3.26,       // USB-C receptacle; L1 is 3.2

  // ---- tube ----
  wall: 2.0, floor: 2.0, roof: 2.0,
  rOut: 4.5, rIn: 2.5,     // corner radii of the tube section
  fit: 0.25,               // board-to-wall clearance across the box
  underGap: 2.0,           // board sits this high: room for J1 solder tails
  ceiling: 8.5,            // inner height
  antennaGap: 10.0,        // air from antenna tip to the closed end
  railW: 1.0,              // rails reach 1.0 mm over the 1.2 mm strips
  slotClear: 0.15,         // board slot height = pcbT + this
  crushBump: 0.25,         // bumps near the stops pinch the board 0.1 mm: no rattle
  bumpX: [8, 14],

  // ---- end cap ----
  flangeT: 3.0, flangeChamfer: 1.0,
  plugLen: 9.0,
  plugClear: 0.1,          // radial clearance plug-to-bore
  grooveX: 5.8,            // gasket groove start, from the open end
  grooveW: 1.8, grooveDepth: 1.2,
  gasketT: 1.7,            // radial thickness of the TPU gasket
  gasketW: 1.6,            // axial width of the gasket
  screwX: 3.0,             // screw axis from the open end (outboard of the gasket)
  screwY: 8.5,
  insertHoleD: 4.0, insertDepth: 6.0, // M3 x 5.7 x 4.6 OD heat-set insert
  clearD: 3.4, cskD: 6.4,  // M3 countersunk (ISO 10642), head 6.0
  spigotLen: 10, spigotOD: 7.0, barbOD: 7.8,

  // ---- cable + tray ----
  cableD: 4.0,             // 4-core 22 AWG
  cableY: -2.0,
  cableZ: 4.25,
  boreD: 4.2,
  bayLen: 21,              // plug inner face to board edge
  trayClear: 0.1,
  trayEndX: -19.5,
  tieX: -36.3, tieW: 2.5, tieT: 1.2, // 2.5 mm zip tie anchors the jacket
  pinD: 3.0, pinTop: 6.6,
  pinAX: -33.0, pinBX: -27.5,
  jacketEndX: -21.5,

  // ---- mounting ----
  mountTieW: 5.5, mountTieDepth: 0.8, mountTieX: [-29.5, 2.0],
}

export function derive(P) {
  const D = { ...P }
  D.pcbBot = P.underGap
  D.pcbTop = P.underGap + P.pcbT
  D.slotTop = D.pcbTop + P.slotClear
  D.boardL = -P.pcbW / 2
  D.boardR = P.pcbW / 2
  D.yIn = P.pcbH / 2 + P.fit
  D.yOut = D.yIn + P.wall
  D.zBot = -P.floor
  D.zTop = P.ceiling + P.roof
  D.xInR = P.antennaTipX + P.antennaGap
  D.xOutR = D.xInR + P.wall
  D.xPlugIn = D.boardL - P.bayLen
  D.xOpen = D.xPlugIn - P.plugLen
  D.xFlange = D.xOpen - P.flangeT
  D.xOutL = D.xFlange              // outer face of the cap (spigot starts here)
  D.cableR = P.cableD / 2
  D.trayTop = P.cableZ - D.cableR
  const R = P.pinD / 2 + D.cableR  // centreline wrap radius around a pin
  D.wrapR = R
  D.pinA = [P.pinAX, P.cableY + R]
  D.pinB = [P.pinBX, D.yIn - 0.2 - D.cableR - R]
  D.screws = [[D.xOpen + P.screwX, P.screwY], [D.xOpen + P.screwX, -P.screwY]]
  D.groove = [D.xOpen + P.grooveX, D.xOpen + P.grooveX + P.grooveW]
  // plug section and the groove floor ("core")
  const pc = P.plugClear, gd = P.grooveDepth
  D.plugSec = { yh: D.yIn - pc, z0: pc, z1: P.ceiling - pc, r: P.rIn - pc }
  D.coreSec = { yh: D.yIn - pc - gd, z0: pc + gd, z1: P.ceiling - pc - gd, r: Math.max(0.3, P.rIn - pc - gd) }
  return D
}

export function buildParts(jscad, params = {}) {
  const P = derive({ ...DEFAULTS, ...params })
  const { cuboid, cylinder, cylinderElliptic, roundedRectangle } = jscad.primitives
  const { union, subtract } = jscad.booleans
  const { translate, rotateY, mirrorY } = jscad.transforms
  const { extrudeLinear } = jscad.extrusions
  const { hull } = jscad.hulls

  const box = (x0, x1, y0, y1, z0, z1) =>
    cuboid({ size: [x1 - x0, y1 - y0, z1 - z0], center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2] })
  const zcyl = ([x, y], r, z0, z1, segments = 40) =>
    cylinder({ radius: r, height: z1 - z0, center: [x, y, (z0 + z1) / 2], segments })
  const xcyl = (y, z, r, x0, x1, segments = 40) =>
    translate([(x0 + x1) / 2, y, z], rotateY(Math.PI / 2, cylinder({ radius: r, height: x1 - x0, segments })))
  // rounded-rectangle prism along x; section spans y = ±yh, z = z0..z1
  const xprism = (yh, z0, z1, r, x0, x1) =>
    translate([x0, 0, 0], rotateY(Math.PI / 2, extrudeLinear({ height: x1 - x0 },
      roundedRectangle({ size: [z1 - z0, 2 * yh], center: [-(z0 + z1) / 2, 0], roundRadius: r, segments: 32 }))))
  const sec = (s, x0, x1) => xprism(s.yh, s.z0, s.z1, s.r, x0, x1)
  const both = (g) => [g, mirrorY(g)]

  // ---------------- TUBE ----------------
  let tube = subtract(
    xprism(P.yOut, P.zBot, P.zTop, P.rOut, P.xOpen, P.xOutR),
    xprism(P.yIn, 0, P.ceiling, P.rIn, P.xOpen - 1, P.xInR),
  )
  const rIn = P.yIn - P.railW
  tube = union(
    tube,
    // lower rails, with a 2 mm lead-in ramp, run from the plug to the stops
    ...both(hull(box(P.xPlugIn, P.xPlugIn + 0.01, rIn, P.yIn, 0, 0.01),
      box(P.xPlugIn + 2, P.xPlugIn + 2.01, rIn, P.yIn, 0, P.pcbBot))),
    ...both(box(P.xPlugIn + 2, P.boardR + 0.1, rIn, P.yIn, 0, P.pcbBot)),
    // upper rails over the board only (the cable needs the corner room in the bay)
    ...both(box(P.trayEndX, P.boardR + 0.1, rIn, P.yIn, P.slotTop, P.ceiling)),
    // end stops for the board's right-hand corners (inside the strips)
    ...both(box(P.boardR + 0.1, P.boardR + 1.1, P.yIn - 1.45, P.yIn, 0, P.ceiling)),
    // crush bumps under the upper rails
    ...P.bumpX.flatMap((x) => both(box(x - 1, x + 1, rIn, P.yIn, P.slotTop - P.crushBump, P.slotTop + 0.01))),
  )
  const mountTies = (z0, z1) => P.mountTieX.map((x) =>
    box(x - P.mountTieW / 2, x + P.mountTieW / 2, -P.yOut - 5, P.yOut + 5, z0, z1))
  tube = subtract(
    tube,
    ...P.screws.map((c) => zcyl(c, P.clearD / 2, P.zBot - 0.1, 0.1, 32)),
    ...P.screws.map(([x, y]) => cylinderElliptic({
      height: (P.cskD - P.clearD) / 2 + 0.01, startRadius: [P.cskD / 2, P.cskD / 2], endRadius: [P.clearD / 2, P.clearD / 2],
      center: [x, y, P.zBot + (P.cskD - P.clearD) / 4], segments: 32,
    })),
    ...mountTies(P.zBot - 1, P.zBot + P.mountTieDepth),
    ...mountTies(P.zTop - P.mountTieDepth, P.zTop + 1),
  )

  // ---------------- END CAP ----------------
  const ch = P.flangeChamfer
  let cap = union(
    xprism(P.yOut, P.zBot, P.zTop, P.rOut, P.xFlange, P.xOpen - ch),
    hull(
      xprism(P.yOut, P.zBot, P.zTop, P.rOut, P.xOpen - ch - 0.01, P.xOpen - ch),
      xprism(P.yOut - ch, P.zBot + ch, P.zTop - ch, P.rOut - ch, P.xOpen - 0.01, P.xOpen),
    ),
    sec(P.plugSec, P.xOpen - 0.01, P.xPlugIn),
    xcyl(P.cableY, P.cableZ, P.spigotOD / 2, P.xFlange - P.spigotLen, P.xFlange + 0.01),
    ...[2, 5].map((o) => xcyl(P.cableY, P.cableZ, P.barbOD / 2, P.xFlange - P.spigotLen + o, P.xFlange - P.spigotLen + o + 1)),
  )
  cap = subtract(
    cap,
    subtract(xprism(P.yIn + 1, -1, P.ceiling + 1, P.rIn + 1, P.groove[0], P.groove[1]), sec(P.coreSec, P.groove[0] - 0.01, P.groove[1] + 0.01)),
    xcyl(P.cableY, P.cableZ, P.boreD / 2, P.xFlange - P.spigotLen - 1, P.xPlugIn + 1),
    ...P.screws.map((c) => zcyl(c, P.insertHoleD / 2, P.plugClear - 0.01, P.plugClear + P.insertDepth, 32)),
  )

  // ---------------- TRAY ----------------
  const tyh = rIn - 0.2
  const tongueEnd = P.boardL - 0.1
  let tray = union(
    box(P.xPlugIn + P.trayClear, P.trayEndX, -tyh, tyh, 0.05, P.trayTop),
    // L-shaped tongues ride over the lower rails into the board slots
    ...both(box(P.trayEndX - 2, tongueEnd, tyh - 0.6, tyh, 0.05, P.pcbTop)),
    ...both(box(P.trayEndX - 2, tongueEnd, tyh - 0.1, P.yIn - 0.15, P.pcbBot + 0.1, P.pcbTop)),
    zcyl(P.pinA, P.pinD / 2, P.trayTop - 0.01, P.pinTop),
    zcyl(P.pinB, P.pinD / 2, P.trayTop - 0.01, P.pinTop),
  )
  const tx0 = P.tieX - P.tieW / 2 - 0.15, tx1 = P.tieX + P.tieW / 2 + 0.15
  const ty = [P.cableY - P.cableR - 0.2 - P.tieT, P.cableY + P.cableR + 0.2]
  tray = subtract(
    tray,
    ...ty.map((y) => box(tx0, tx1, y, y + P.tieT, -1, P.trayTop + 1)),
    box(tx0, tx1, ty[0], ty[1] + P.tieT, -1, 0.05 + 1.0),
  )

  // ---------------- GASKET (TPU) ----------------
  const c = P.coreSec, gt = P.gasketT
  const gx = (P.groove[0] + P.groove[1]) / 2
  const gasket = subtract(
    xprism(c.yh + gt, c.z0 - gt, c.z1 + gt, c.r + gt, gx - P.gasketW / 2, gx + P.gasketW / 2),
    sec(c, gx - P.gasketW / 2 - 0.01, gx + P.gasketW / 2 + 0.01),
  )

  return { P, tube, cap, tray, gasket }
}

// Cable centreline in the bay (xy, at z = cableZ): straight in under pin A,
// wrap around A, internal tangent to B, wrap over B, then to the jacket end.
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
  const tA = aAM - Math.acos(R / dAM)
  const tB = tA + Math.PI
  const E = [P.jacketEndX, (P.j1Y[0] + P.j1Y[3]) / 2 + 1.2]
  const dBE = Math.hypot(E[0] - B[0], E[1] - B[1])
  const aBE = Math.atan2(E[1] - B[1], E[0] - B[0])
  const eB = aBE + Math.acos(R / dBE)
  line([P.xOutL - P.spigotLen - 10, P.cableY], [A[0], A[1] - R])
  arc(A, -Math.PI / 2, tA)
  line([A[0] + R * Math.cos(tA), A[1] + R * Math.sin(tA)], [B[0] + R * Math.cos(tB), B[1] + R * Math.sin(tB)])
  arc(B, tB, eB)
  line([B[0] + R * Math.cos(eB), B[1] + R * Math.sin(eB)], E)
  pts.push(E)
  return { pts, E, wrapA: tA + Math.PI / 2, wrapB: tB - eB }
}
