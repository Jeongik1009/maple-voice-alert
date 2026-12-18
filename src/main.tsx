import { render } from "preact";
import { App } from "./ui/App";
import { Controller } from "./ui/controller";
import css from "./ui/style.css?inline";

const style = document.createElement("style");
style.textContent = css;
document.head.appendChild(style);

const controller = new Controller();
// E2E 점검용 핸들(게임 입력과 무관, 읽기 전용 상태 확인에만 씀)
(window as unknown as { __mva: Controller }).__mva = controller;
render(<App c={controller} />, document.getElementById("app")!);
