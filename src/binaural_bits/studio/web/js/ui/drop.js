/** Let files be dropped anywhere on the page. @param {(file: File) => void} open */
export function acceptDrops(open) {
  const carriesFile = (event) => event.dataTransfer?.types.includes("Files");
  let inside = 0; // enter and leave come for every element on the way
  const show = (depth) => {
    inside = Math.max(0, depth);
    document.body.classList.toggle("dropping", inside > 0);
  };
  addEventListener("dragenter", (event) => carriesFile(event) && show(inside + 1));
  addEventListener("dragleave", (event) => carriesFile(event) && show(inside - 1));
  addEventListener("dragover", (event) => carriesFile(event) && event.preventDefault());
  addEventListener("drop", (event) => {
    if (!carriesFile(event)) return;
    event.preventDefault();
    show(0);
    open(event.dataTransfer.files[0]);
  });
}
