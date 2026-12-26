import React from "react";
import ReactDOM from "react-dom/client";
import {Navigation} from "./Navigation.js";
const query=new URLSearchParams(location.search);
const App=React.lazy(()=>query.has("soundtracks")?import("./Soundtracks.js"):import("./StudioApp.js"));
const Engineering=React.lazy(()=>import("./Engineering.js"));
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <React.Suspense fallback={null}>{query.has("engineering")?<Engineering navigation={<Navigation page="Engineering"/>}/>:<App />}</React.Suspense>
  </React.StrictMode>
);


