// The local copy is generated with the JSON so both pages also open from disk.
async function loadData(name, key) {
  if (location.protocol === "file:") {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "data/" + name + ".js";
      script.onload = () => resolve(window[key]);
      script.onerror = () => reject(new Error(script.src));
      document.head.append(script);
    });
  }
  const response = await fetch("data/" + name + ".json", {cache: "no-store"});
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}
