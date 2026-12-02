import { useState } from "preact/hooks";
import type { ParamEncoding, ParamLocation, ParamValueType } from "../../shared/params";
import type { AddLocationOption } from "./params-helpers";

type Props = {
  locations: readonly AddLocationOption[];
  onAdd: (entry: {
    location: ParamLocation;
    name: string;
    value: string;
    encoding?: ParamEncoding;
    valueType?: ParamValueType;
  }) => boolean;
  onCancel: () => void;
};

export function ParamAddForm({ locations, onAdd, onCancel }: Props) {
  const defaultLoc = locations[0]?.location ?? "query";
  const [location, setLocation] = useState<ParamLocation>(defaultLoc);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [encoding, setEncoding] = useState<ParamEncoding>(
    defaultLoc === "form" ? "form" : "percent",
  );
  const [valueType, setValueType] = useState<ParamValueType>("string");

  const activeLoc = locations.some((l) => l.location === location) ? location : defaultLoc;
  const isUrlEncoded = activeLoc === "query" || activeLoc === "form";
  const isJson = activeLoc === "json";

  function handleLocationChange(next: ParamLocation): void {
    setLocation(next);
    if (next === "form") setEncoding("form");
    else if (next === "query") setEncoding("percent");
  }

  function handleSubmit(e: Event): void {
    e.preventDefault();
    const payload: {
      location: ParamLocation;
      name: string;
      value: string;
      encoding?: ParamEncoding;
      valueType?: ParamValueType;
    } = { location: activeLoc, name, value };
    if (isUrlEncoded) payload.encoding = encoding;
    if (isJson) payload.valueType = valueType;
    if (onAdd(payload)) {
      setName("");
      setValue("");
      onCancel();
    }
  }

  return (
    <form class="params-add-form" data-testid="params-add-form" onSubmit={handleSubmit}>
      <select
        data-testid="params-add-location"
        aria-label="New parameter location"
        value={activeLoc}
        onChange={(e) => handleLocationChange(e.currentTarget.value)}
      >
        {locations.map((opt) => (
          <option key={opt.location} value={opt.location}>
            {opt.label}
          </option>
        ))}
      </select>
      <input
        type="text"
        data-testid="params-add-name"
        aria-label="New parameter name"
        placeholder="Name"
        value={name}
        onInput={(e) => setName(e.currentTarget.value)}
      />
      <input
        type="text"
        data-testid="params-add-value"
        aria-label="New parameter value"
        placeholder="Value"
        value={value}
        onInput={(e) => setValue(e.currentTarget.value)}
      />
      {isUrlEncoded && (
        <select
          data-testid="params-add-encoding"
          aria-label="New parameter encoding"
          value={encoding}
          onChange={(e) => setEncoding(e.currentTarget.value as ParamEncoding)}
        >
          <option value="percent">%20</option>
          <option value="form">+</option>
        </select>
      )}
      {isJson && (
        <select
          data-testid="params-add-type"
          aria-label="New parameter type"
          value={valueType}
          onChange={(e) => setValueType(e.currentTarget.value)}
        >
          <option value="string">string</option>
          <option value="number">number</option>
          <option value="boolean">boolean</option>
          <option value="null">null</option>
        </select>
      )}
      <button type="submit" class="primary" data-testid="params-add-submit">
        Add
      </button>
      <button type="button" data-testid="params-add-cancel" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}
