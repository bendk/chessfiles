import { Match, Switch, createEffect, createSignal } from "solid-js";
import type { AppStorage } from "~/lib/storage";
import type { Training as TrainingObj } from "~/lib/training";
import type { AppControls, StatusTracker } from "~/components";
import { TrainingList } from "./List";
import { TrainingSession } from "./Session";
import type { Book } from "~/lib/node";

/**
 * Training session to open when the page is loaded
 */
export interface InitialTraining {
  bookPath: string;
  book: Book;
  training: TrainingObj;
}

export interface TrainingProps {
  storage: AppStorage;
  status: StatusTracker;
  controls: AppControls;
  initialTraining?: InitialTraining;
}

export function Training(props: TrainingProps) {
  // The initial training is only used to start the page
  const initial = props.initialTraining;
  const [trainingSessionData, setTrainingSessionData] = createSignal<
    [string, Book, TrainingObj] | null
  >(initial ? [initial.bookPath, initial.book, initial.training] : null);

  // If we opened a training session directly, then exited that session, go back to home
  createEffect(() => {
    if (initial !== undefined && trainingSessionData() === null) {
      props.controls.setPage({ name: "home" });
    }
  });

  return (
    <Switch>
      <Match when={trainingSessionData() === null}>
        <TrainingList
          storage={props.storage}
          status={props.status}
          openTraining={async (bookPath) => {
            const [book, training] =
              await props.storage.loadBookAndTraining(bookPath);
            setTrainingSessionData([bookPath, book, training]);
          }}
          controls={props.controls}
        />
      </Match>
      <Match when={trainingSessionData()} keyed>
        {([bookPath, book, training]) => (
          <TrainingSession
            storage={props.storage}
            status={props.status}
            book={book}
            bookPath={bookPath}
            training={training}
            controls={props.controls}
            onExit={() => setTrainingSessionData(null)}
          />
        )}
      </Match>
    </Switch>
  );
}
