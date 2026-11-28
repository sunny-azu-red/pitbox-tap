import type { ChipProps } from "@tscircuit/props"

const pinLabels = {
  pin1: ["D"],
  pin2: ["GND"],
  pin3: ["VCC"],
  pin4: ["R"],
  pin5: ["VREF"],
  pin6: ["CANL"],
  pin7: ["CANH"],
  pin8: ["RS"]
} as const

const pinAttributes = {
  pin2: {requiresGround: true},
  pin3: {requiresPower: true, shouldHaveDecouplingCapacitor: true},
  pin5: {isOutput: true},
  pin6: {isBidirectional: true},
  pin7: {isBidirectional: true},
  pin8: {isInput: true},
  pin4: {isOutput: true},
  pin1: {isInput: true}
} satisfies NonNullable<ChipProps["pinAttributes"]>

export const SN65HVD230DR = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      pinAttributes={pinAttributes}
      supplierPartNumbers={{
  "jlcpcb": [
    "C12084"
  ]
}}
      manufacturerPartNumber="SN65HVD230DR"
      footprint="soic8_pillpads_w7mm_pw0.59mm_pl1.8mm_pin1location(leftside,bottom)"
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C12084.obj?uuid=ec3b9f9b31a74655be3e55848dbee9c1",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C12084.step?uuid=ec3b9f9b31a74655be3e55848dbee9c1",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: -0.000012700000070253736, y: 0, z: 0 },
      }}
      {...props}
    />
  )
}