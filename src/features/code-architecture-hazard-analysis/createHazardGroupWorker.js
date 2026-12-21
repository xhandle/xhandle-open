export default function createHazardGroupWorker(){
  return new Worker(new URL('./hazardGroupWorker.js',import.meta.url));
}
