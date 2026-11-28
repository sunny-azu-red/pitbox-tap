import type { InductorProps } from "@tscircuit/props"

export const MSS6132T_223MLC = (props: Omit<InductorProps, "inductance">) => {
  return (
    <inductor
      inductance="22uH"
      supplierPartNumbers={{
  "jlcpcb": [
    "C7276166"
  ]
}}
      manufacturerPartNumber="MSS6132T-223MLC"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} points={[{x: "-0.9899904mm", y: "-3.0499939mm"}, {x: "-0.9899904mm", y: "-2.2399879mm"}, {x: "-1.0499852mm", y: "-2.1999829mm"}, {x: "-1.2499848mm", y: "-2.0999831mm"}, {x: "-1.4100048mm", y: "-1.9899757mm"}, {x: "-1.5199868mm", y: "-1.9099911mm"}, {x: "-1.5999968mm", y: "-1.8399887mm"}, {x: "-1.6999966mm", y: "-1.7399889mm"}, {x: "-1.7999964mm", y: "-1.6399891mm"}, {x: "-1.8899886mm", y: "-1.5399893mm"}, {x: "-1.9400012mm", y: "-1.4699869mm"}, {x: "-1.9699986mm", y: "-1.4199743mm"}, {x: "-1.999996mm", y: "-1.3799947mm"}, {x: "-2.040001mm", y: "-1.3299821mm"}, {x: "-2.080006mm", y: "-1.2599797mm"}, {x: "-2.0999958mm", y: "-1.2199747mm"}, {x: "-2.149983mm", y: "-1.1399901mm"}, {x: "-2.2199854mm", y: "-0.9699879mm"}, {x: "-2.269998mm", y: "-0.8699881mm"}, {x: "-2.310003mm", y: "-0.7299833mm"}, {x: "-2.3800054mm", y: "-0.4299839mm"}, {x: "-2.419985mm", y: "-0.1099947mm"}, {x: "-2.4100028mm", y: "0.1800225mm"}, {x: "-2.3699978mm", y: "0.4400169mm"}, {x: "-2.310003mm", y: "0.6900037mm"}, {x: "-2.2199854mm", y: "0.9200007mm"}, {x: "-2.1299932mm", y: "1.1200003mm"}, {x: "-2.0299934mm", y: "1.2900025mm"}, {x: "-1.9400012mm", y: "1.4300073mm"}, {x: "-1.7800066mm", y: "1.6100171mm"}, {x: "-1.6599916mm", y: "1.7300067mm"}, {x: "-1.459992mm", y: "1.9000089mm"}, {x: "-1.2199874mm", y: "2.0600035mm"}, {x: "-0.9899904mm", y: "2.1800185mm"}, {x: "-0.9899904mm", y: "3.0499939mm"}, {x: "-3.0499812mm", y: "3.0499939mm"}, {x: "-3.0499812mm", y: "-3.0499939mm"}]} shape="polygon" />
<smtpad portHints={["pin2"]} points={[{x: "0.989965mm", y: "3.0499939mm"}, {x: "0.9899904mm", y: "2.2400133mm"}, {x: "1.0499598mm", y: "2.1999829mm"}, {x: "1.2499594mm", y: "2.0999831mm"}, {x: "1.4100048mm", y: "1.9900011mm"}, {x: "1.5199868mm", y: "1.9100165mm"}, {x: "1.5999968mm", y: "1.8399887mm"}, {x: "1.6999712mm", y: "1.7400143mm"}, {x: "1.799971mm", y: "1.6400145mm"}, {x: "1.8899632mm", y: "1.5399893mm"}, {x: "1.9400012mm", y: "1.4700123mm"}, {x: "1.9699986mm", y: "1.4199997mm"}, {x: "1.999996mm", y: "1.3800201mm"}, {x: "2.0399756mm", y: "1.3300075mm"}, {x: "2.080006mm", y: "1.2599797mm"}, {x: "2.0999704mm", y: "1.2199747mm"}, {x: "2.1499576mm", y: "1.1400155mm"}, {x: "2.21996mm", y: "0.9700133mm"}, {x: "2.269998mm", y: "0.8700135mm"}, {x: "2.310003mm", y: "0.7300087mm"}, {x: "2.37998mm", y: "0.4299839mm"}, {x: "2.4199596mm", y: "0.1100201mm"}, {x: "2.4099774mm", y: "-0.1800225mm"}, {x: "2.3699724mm", y: "-0.4400169mm"}, {x: "2.310003mm", y: "-0.6900037mm"}, {x: "2.21996mm", y: "-0.9199753mm"}, {x: "2.1299678mm", y: "-1.1200003mm"}, {x: "2.0299934mm", y: "-1.2900025mm"}, {x: "1.9400012mm", y: "-1.4300073mm"}, {x: "1.7800066mm", y: "-1.6100171mm"}, {x: "1.6599916mm", y: "-1.7300067mm"}, {x: "1.4599666mm", y: "-1.8999835mm"}, {x: "1.219962mm", y: "-2.0600035mm"}, {x: "0.9899904mm", y: "-2.1800185mm"}, {x: "0.9899904mm", y: "-3.0499685mm"}, {x: "3.0499812mm", y: "-3.0499685mm"}, {x: "3.0499812mm", y: "3.0499939mm"}]} shape="polygon" />
{/* Router anchors: rectangles fully inside the curved Coilcraft pads (same
    copper, same pins) so the autorouter has a convex pad to land on. */}
<smtpad portHints={["pin1"]} pcbX="-2.75mm" pcbY="0mm" width="0.6mm" height="3mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="2.75mm" pcbY="0mm" width="0.6mm" height="3mm" shape="rect" />
<silkscreenpath route={[{"x":-0.7643875999999636,"y":-3.1000318999999763},{"x":0.7643876000000773,"y":-3.1000318999999763}]} />
<silkscreenpath route={[{"x":-0.7643875999999636,"y":3.099955699999896},{"x":0.7643622000001642,"y":3.099955699999896}]} />
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="0mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-3.3000065999999606,"y":3.3000701000000845},{"x":3.299981199999934,"y":3.3000701000000845},{"x":3.299981199999934,"y":-3.299993900000004},{"x":-3.3000065999999606,"y":-3.299993900000004},{"x":-3.3000065999999606,"y":3.3000701000000845}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C7276166.obj?uuid=05f6bc39bd2e40339d0d4ca88c8cb733",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C7276166.step?uuid=05f6bc39bd2e40339d0d4ca88c8cb733",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0.000012699999842880061, y: -0.00007619999996677507, z: -0.2 },
      }}
      {...props}
    />
  )
}