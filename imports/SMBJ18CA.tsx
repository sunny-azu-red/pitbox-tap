import type { ChipProps } from "@tscircuit/props"

const pinLabels = {
  pin1: ["K"],
  pin2: ["A"]
} as const

export const SMBJ18CA = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      pinAttributes={{ pin1: { requiresPower: true }, pin2: { requiresGround: true } }}
      symbol={
        <symbol>
          <port name="pin2" pinNumber={2} aliases={["A"]} direction="right" schX={0.4} schY={0} schStemLength={0.2} />
          <port name="pin1" pinNumber={1} aliases={["K"]} direction="left" schX={-0.4} schY={0} schStemLength={0.2} />
          <schematicpath points={[{"x":-0.2,"y":0.1},{"x":0,"y":0},{"x":-0.2,"y":-0.1},{"x":-0.2,"y":0.1}]} strokeColor="#880000" />
          <schematicpath points={[{"x":0.2,"y":0.1},{"x":0,"y":0},{"x":0.2,"y":-0.1},{"x":0.2,"y":0.1}]} strokeColor="#880000" />
          <schematicpath points={[{"x":-0.04,"y":0.12},{"x":-0.04,"y":0.12},{"x":0,"y":0.12},{"x":0,"y":-0.12},{"x":0.04,"y":-0.12},{"x":0.04,"y":-0.12}]} strokeColor="#880000" />
          <schematictext schX={0} schY={0.32} text="{NAME}" fontSize={0.2} anchor="bottom_center" />
        </symbol>
      }
      supplierPartNumbers={{
  "jlcpcb": [
    "C83327"
  ]
}}
      manufacturerPartNumber="SMBJ18CA"
      footprint="smdpads2_p4.7818mm_pw2.0475mm_ph2.4mm_cyw7.3293mm_cyh4.1mm"
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C83327.obj?uuid=dfcbf83754944015b911a9e368f2919e",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C83327.step?uuid=dfcbf83754944015b911a9e368f2919e",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: -0.1 },
      }}
      {...props}
    />
  )
}