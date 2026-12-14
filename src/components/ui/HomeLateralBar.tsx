import Button from "./Button";
import Tooltip from "./Tooltip";
import homeIcon from "../../assets/fork.png";
import dashboardIcon from "../../assets/dashboard_silver.png";
import { useApp } from "../../context/AppContext";

export type HomePage = "welcome" | "multi-dashboard";

/** Barra lateral da tela inicial (quando nenhum projeto está ativo). */
export default function HomeLateralBar(props: {
  active: HomePage;
  onChangeActive: (page: HomePage) => void;
}) {
  const { t } = useApp();

  return (
    <div class="flex flex-col shrink-0 mt-2 mb-2" style={{ "width": "56px", "min-width": "56px" }}>
      <Tooltip text={t("multi_dashboard").home} class="mb-2">
        <Button class={`left-btn w-full ${props.active === "welcome" ? "selected" : ""}`} onClick={() => props.onChangeActive("welcome")}>
          <img src={homeIcon} alt="Dev Brook" class="h-10 w-10 object-contain" />
        </Button>
      </Tooltip>
      <Tooltip text={t("multi_dashboard").dashboards} class="mb-2">
        <Button class={`left-btn w-full ${props.active === "multi-dashboard" ? "selected" : ""}`} onClick={() => props.onChangeActive("multi-dashboard")}>
          <img src={dashboardIcon} class="h-10" />
        </Button>
      </Tooltip>
    </div>
  );
}
