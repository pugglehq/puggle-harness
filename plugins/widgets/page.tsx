import { definePage, type Thing } from "puggle/page";

/** On an origin of its own, without the network: the window serves it. Windows gives a scheme of an app the form of a host. */
const base = location.protocol === "app:" ? "widget://localhost/" : "http://widget.localhost/";
const Widget = ({ thing }: { thing: Thing }) => <iframe key={thing.version} className="widget" title={thing.title} sandbox="allow-scripts" src={`${base}${thing.id}?v=${thing.version}`} />;
export default definePage((page) => page.thingView("widget", Widget));
