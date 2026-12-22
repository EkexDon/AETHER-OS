import { useStudyStore } from "../../lib/studyStore";
import { AddCardModal } from "./AddCardModal";
import { GenerateModal } from "./GenerateModal";

/** Hosts the Study dialogs so the palette commands work from every view. */
export function StudyDialogs() {
  const generateFor = useStudyStore((s) => s.generateFor);
  const addTo = useStudyStore((s) => s.addTo);
  return (
    <>
      {generateFor !== null && <GenerateModal initialNote={generateFor} />}
      {addTo !== null && <AddCardModal initialNote={addTo} />}
    </>
  );
}
