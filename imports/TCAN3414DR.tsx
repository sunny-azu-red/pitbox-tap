import type { ChipProps } from "@tscircuit/props"

const pinLabels = {
  pin1: ["TXD"],
  pin2: ["GND"],
  pin3: ["VCC"],
  pin4: ["RXD"],
  pin5: ["SHDN"],
  pin6: ["CANL"],
  pin7: ["CANH"],
  pin8: ["STB"]
} as const

// TI SLLSFS8A: TXD (pull-up), RXD, SHDN (pull-down, high = shutdown),
// STB (pull-up, high = standby: driver off, RXD only reports wake-up).
// Pin 5 is SHDN on the TCAN3414 (VIO only exists on the TCAN3413).
const pinAttributes = {
  pin1: {isInput: true},
  pin2: {requiresGround: true},
  pin3: {requiresPower: true, shouldHaveDecouplingCapacitor: true},
  pin4: {isOutput: true},
  pin5: {isInput: true},
  pin6: {isBidirectional: true},
  pin7: {isBidirectional: true},
  pin8: {isInput: true}
} satisfies NonNullable<ChipProps["pinAttributes"]>

export const TCAN3414DR = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      pinAttributes={pinAttributes}
      supplierPartNumbers={{
  "jlcpcb": [
    "C22396693"
  ]
}}
      manufacturerPartNumber="TCAN3414DR"
      footprint="soic8_pillpads_w7mm_pw0.59mm_pl1.8mm_pin1location(leftside,bottom)"
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C22396693.obj?uuid=ec3b9f9b31a74655be3e55848dbee9c1",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C22396693.step?uuid=ec3b9f9b31a74655be3e55848dbee9c1",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: -0.000012700000070253736, y: 0, z: 0 },
      }}
      {...props}
    />
  )
}