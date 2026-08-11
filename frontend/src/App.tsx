import { useEffect, useState } from "react";

type HealthResponse = {
  status: string;
};


function App() {
  const [backendStatus, setBackendStatus] =
    useState<string>("checking...");

  useEffect(() => {
    async function checkBackend() {
      try {
        const response = await fetch("/api/v1/health");

        if (!response.ok) {
          throw new Error(
            `HTTP error: ${response.status}`,
          );
        }

        const data: HealthResponse =
          await response.json();

        setBackendStatus(
          data.status === "ok"
            ? "connected"
            : "unexpected response",
        );
      } catch (error) {
        console.error(error);
        setBackendStatus("disconnected");
      }
    }

    checkBackend();
  }, []);

  return (
    <main>
      <h1>Rupan: Rusty Pose Annotation Tool</h1>
      <p>
        Backend: {backendStatus}
      </p>
    </main>
  )
}

export default App
