import { definePage } from "puggle/page";
import { TextThing } from "../documents/page.tsx";

export default definePage((page) => page.thingView("instructions", TextThing));
