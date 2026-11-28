import type { ChipProps } from "@tscircuit/props"

/**
 * Exposed BOOT / GND pads (right pad = GPIO9/BOOT, left pad = GND), labelled
 * "BOOT" on the top silkscreen: bridge with tweezers while plugging in USB-C to
 * hold GPIO9 low and enter the ROM serial/USB bootloader. Bare copper only,
 * so it is excluded from BOM / pick-and-place.
 */
const pinLabels = {
  pin1: "BOOT",
  pin2: "GND",
} as const

export const BootPads = (props: ChipProps<typeof pinLabels>) => (
  <jumper
    {...props}
    pinLabels={pinLabels}
    pinAttributes={{ BOOT: { isInput: true, mustBeConnected: true }, GND: { requiresGround: true, mustBeConnected: true } }}
    doNotPlace
    footprint={
      <footprint insertionDirection="from_above">
        <courtyardrect pcbX={0} pcbY={0.3} width="2.2mm" height="1.9mm" />
        <smtpad portHints={["pin1"]} pcbX={0.6} pcbY={0} width="0.8mm" height="1mm" shape="rect" />
        <smtpad portHints={["pin2"]} pcbX={-0.6} pcbY={0} width="0.8mm" height="1mm" shape="rect" />
        {/* "BOOT" label directly above the pad pair; bridge both pads */}
        <silkscreentext text="BOOT" pcbX={0} pcbY={0.95} anchorAlignment="center" fontSize="0.7mm" />
      </footprint>
    }
  />
)
