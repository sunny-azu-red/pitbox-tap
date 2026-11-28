import type { ChipProps } from "@tscircuit/props"

const pinAttributes = {
  V12: { providesPower: true, mustBeConnected: true },
  GND: { requiresGround: true, mustBeConnected: true },
  CANL: { isBidirectional: true, mustBeConnected: true },
  CANH: { isBidirectional: true, mustBeConnected: true },
} as const

/**
 * Four large through-hole solder pads for the bike harness pigtail.
 * 2.0 mm copper, 1.0 mm drill, 2.3 mm pitch, labelled on top silkscreen.
 * Pin order top -> bottom: 12V, GND, CANL, CANH. Hand-soldered wires, so
 * the "part" is excluded from BOM / pick-and-place.
 */
const pinLabels = {
  pin1: "V12",
  pin2: "GND",
  pin3: "CANL",
  pin4: "CANH",
} as const

const PITCH = 2.3
const LABELS = ["12V", "GND", "CANL", "CANH"]

export const PigtailPads = (props: ChipProps<typeof pinLabels>) => (
  <connector
    {...(props as any)}
    pinLabels={pinLabels}
    pinAttributes={pinAttributes}
    doNotPlace
    footprint={
      <footprint insertionDirection="from_above">
        <courtyardrect pcbX={0} pcbY={0} width="2.1mm" height="9.0mm" />
        {LABELS.map((label, i) => {
          const y = (1.5 - i) * PITCH
          return (
            <>
              <platedhole
                key={`h${i}`}
                portHints={[`pin${i + 1}`]}
                pcbX={0}
                pcbY={y}
                shape="circle"
                outerDiameter="2mm"
                holeDiameter="1mm"
              />
              <silkscreentext
                key={`t${i}`}
                text={label}
                pcbX={1.25}
                pcbY={y}
                anchorAlignment="center_left"
                fontSize="0.7mm"
              />
            </>
          )
        })}
      </footprint>
    }
  />
)
