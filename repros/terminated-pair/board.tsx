function PortPair({ name, pcbX }: { name: string; pcbX: number }) {
  return (
    <chip
      name={name}
      pcbX={pcbX}
      pinLabels={{ pin1: "P", pin2: "N" }}
      footprint={
        <footprint>
          <smtpad
            portHints={["pin1"]}
            shape="rect"
            width={0.24}
            height={0.2}
            pcbY={0.2}
          />
          <smtpad
            portHints={["pin2"]}
            shape="rect"
            width={0.24}
            height={0.2}
            pcbY={-0.2}
          />
        </footprint>
      }
    />
  )
}

export default function TerminatedPair() {
  return (
    <board
      width={16}
      height={8}
      layers={2}
      minTraceWidth={0.15}
      routeRemaining={false}
    >
      <PortPair name="U_SRC" pcbX={-5} />
      <PortPair name="U_LOAD" pcbX={3} />
      <resistor
        name="R1"
        footprint="0402"
        resistance="50"
        pcbX={4.5}
        pcbY={1.2}
      />
      <resistor
        name="R2"
        footprint="0402"
        resistance="50"
        pcbX={4.5}
        pcbY={-1.2}
      />
      <trace name="P" path={["U_SRC.P", "U_LOAD.P", "R1.pin1"]} />
      <trace name="N" path={["U_SRC.N", "U_LOAD.N", "R2.pin1"]} />
      <trace from="R1.pin2" to="R2.pin2" />
      <autoroutingphase
        name="link"
        phaseIndex={0}
        autorouter="bus_lanes"
        connections={["P", "N"]}
      />
      <bus
        name="link_paths"
        connections={["P", "N"]}
        pcbAllowedLayers={["top"]}
      />
      <differentialpair
        name="link_pair"
        positiveConnection="P"
        negativeConnection="N"
        pcbTraceGap={0.25}
        maxLengthSkew={0.05}
      />
    </board>
  )
}
