import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Alert, BackHandler } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { t } from './src/i18n';
import { newCustomPlan, Plan, programIdOf } from './src/plants/plans';
import { DEMO_GARDEN_ID } from './src/demo';
import { FertiliserGarden } from './src/plants/fertiliserReminders';
import {
  availableReadings,
  Bed,
  BED_START_EC,
  measuredEcOf,
  supportsUserNutrientCalibration,
} from './src/protocol';
import { scheduleFertiliserReminders } from './src/reminder';
import { podDraft, podNumber } from './src/plants/pods';
import { Plans, usePlans } from './src/plants/usePlans';
import { usePods } from './src/plants/usePods';
import { GardenScreen } from './src/screens/GardenScreen';
import { PlanEditorScreen } from './src/screens/PlanEditorScreen';
import { PlansScreen } from './src/screens/PlansScreen';
import { PodScreen } from './src/screens/PodScreen';
import { ScanScreen } from './src/screens/ScanScreen';
import { useTheme } from './src/theme';
import { Garden, useGarden } from './src/useGarden';

type Route =
  | { screen: 'garden' }
  | { screen: 'plans'; bedIndex: number; starting: boolean }
  | { screen: 'pod'; bedIndex: number; slot: number }
  | { screen: 'editor'; bedIndex: number; starting: boolean; plan: Plan; isNew: boolean };

const GARDEN: Route = { screen: 'garden' };

function previous(route: Route): Route {
  return route.screen === 'editor'
    ? { screen: 'plans', bedIndex: route.bedIndex, starting: route.starting }
    : GARDEN;
}

function withBed(beds: [Bed, Bed], index: number, bed: Bed): [Bed, Bed] {
  return index === 0 ? [bed, beds[1]] : [beds[0], bed];
}

function fertiliserGarden(garden: Garden, plans: Plans): FertiliserGarden {
  return {
    id: garden.id,
    name: garden.name,
    measured:
      measuredEcOf(garden.status, garden.sensorConfig) !== null &&
      availableReadings(garden.status, garden.sensorConfig).water,
    beds: garden.beds.flatMap((bed, index) =>
      bed.startedAt
        ? [
            {
              number: index + 1,
              startedAt: bed.startedAt.getTime(),
              plan: plans.planForBed(index, bed.programId),
            },
          ]
        : [],
    ),
  };
}

export default function App() {
  const theme = useTheme();
  const {
    bluetoothOn,
    permitted,
    state,
    error,
    nothingFound,
    calibration,
    nutrientCalibration,
    connect,
    disconnect,
    saveLight,
    saveBeds,
    saveSensorBar,
    calibrateFillLevel,
    calibrateNutrientSensor,
    setUserNutrientBaseline,
  } = useGarden();
  const [route, setRoute] = useState<Route>(GARDEN);
  const connectedGarden = state.phase === 'connected' ? state.garden : null;
  const [lastGarden, setLastGarden] = useState(connectedGarden);
  if (connectedGarden && connectedGarden !== lastGarden) {
    setLastGarden(connectedGarden);
    if (connectedGarden.id !== lastGarden?.id) {
      setRoute(GARDEN);
    }
  }
  // The plan editor and the pod screen only change what is on the phone. They
  // stay open when the connection drops, so that nothing typed there is lost.
  const editing = route.screen === 'editor' || route.screen === 'pod';
  const garden = connectedGarden ?? (editing ? lastGarden : null);
  const device = garden ? { id: garden.id, series: garden.series } : null;
  const plans = usePlans(device);
  const pods = usePods(device);

  // Compared as text, because the status brings a new garden every few seconds.
  const toRemind =
    garden && garden.id !== DEMO_GARDEN_ID ? JSON.stringify(fertiliserGarden(garden, plans)) : null;
  useEffect(() => {
    if (toRemind) {
      scheduleFertiliserReminders(JSON.parse(toRemind)).catch((reminderError) =>
        console.warn('Could not schedule the fertiliser reminders', reminderError),
      );
    }
  }, [toRemind]);

  const goBack = () => setRoute(previous);
  // The back button and gesture of Android.
  const canGoBack = garden !== null && route.screen !== 'garden';
  useEffect(() => {
    if (!canGoBack) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setRoute(previous);
      return true;
    });
    return () => subscription.remove();
  }, [canGoBack]);

  const connected = (garden: Garden) => {
    const userNutrientCalibration =
      garden.sensorConfig.tds > 0 && supportsUserNutrientCalibration(garden.firmware);
    if (route.screen === 'plans') {
      const { bedIndex, starting } = route;
      const bed = garden.beds[bedIndex];
      const current = starting ? null : plans.planForBed(bedIndex, bed.programId);
      const factoryEc = garden.status.factoryEc;
      return (
        <PlansScreen
          plans={plans}
          bedIndex={bedIndex}
          starting={starting}
          selectedKey={current?.key ?? null}
          onSelect={(plan) => {
            const apply = async (freshWater: boolean) => {
              setRoute(GARDEN);
              const saved = await saveBeds(
                withBed(garden.beds, bedIndex, {
                  startedAt: starting ? new Date() : bed.startedAt,
                  programId: programIdOf(plan),
                }),
              );
              if (!saved) {
                return;
              }
              plans.assign(bedIndex, plan.key);
              if (starting) {
                pods.clearBed(bedIndex);
              }
              if (freshWater) {
                setUserNutrientBaseline(true);
              }
            };
            // As in the original app: water that already reads high before any
            // fertiliser is added gets a warning first.
            const applyWithFreshWater = () => {
              if (factoryEc < BED_START_EC) {
                apply(true);
                return;
              }
              Alert.alert(t('hard_water_title'), t('hard_water_message'), [
                { text: t('cancel'), style: 'cancel' },
                { text: t('hard_water_confirm'), onPress: () => apply(true) },
              ]);
            };
            // The beds share one tank. Only fresh water may become the starting
            // value; fertilised water would read far too low from then on.
            if (starting && userNutrientCalibration && factoryEc > 0) {
              Alert.alert(t('fresh_water_title'), t('fresh_water_message'), [
                { text: t('cancel'), style: 'cancel' },
                { text: t('fresh_water_no'), onPress: () => apply(false) },
                { text: t('fresh_water_yes'), onPress: applyWithFreshWater },
              ]);
            } else {
              apply(false);
            }
          }}
          onEdit={(plan) => setRoute({ screen: 'editor', bedIndex, starting, plan, isNew: false })}
          onCreate={() =>
            setRoute({
              screen: 'editor',
              bedIndex,
              starting,
              plan: newCustomPlan(Date.now().toString(36), garden.series),
              isNew: true,
            })
          }
          onBack={goBack}
        />
      );
    }
    if (route.screen === 'editor') {
      return (
        <PlanEditorScreen
          plan={route.plan}
          isNew={route.isNew}
          onSave={(plan) => {
            plans.savePlan(plan);
            goBack();
          }}
          onDelete={(plan) => {
            plans.deletePlan(plan.key);
            goBack();
          }}
          onBack={goBack}
        />
      );
    }
    if (route.screen === 'pod') {
      const { bedIndex, slot } = route;
      const bed = garden.beds[bedIndex];
      if (bed.startedAt) {
        const pod = pods.podAt(bedIndex, slot);
        const plan = plans.planForBed(bedIndex, bed.programId);
        return (
          <PodScreen
            bedNumber={bedIndex + 1}
            podNumber={podNumber(pods.count, bedIndex, slot)}
            pod={pod}
            draft={podDraft(pod, { plan, startedAt: bed.startedAt })}
            types={plans.plans.filter((candidate) => candidate.builtIn)}
            onSave={(next) => {
              pods.setPod(bedIndex, slot, next);
              goBack();
            }}
            onBack={goBack}
          />
        );
      }
    }
    return (
      <GardenScreen
        garden={garden}
        plans={plans}
        pods={pods}
        onOpenPod={(bedIndex, slot) => setRoute({ screen: 'pod', bedIndex, slot })}
        error={error}
        calibration={calibration}
        nutrientCalibration={nutrientCalibration}
        onCalibrate={calibrateFillLevel}
        onCalibrateNutrient={calibrateNutrientSensor}
        onSaveSensorBar={saveSensorBar}
        onSaveLight={saveLight}
        onChoosePlan={(bedIndex) => setRoute({ screen: 'plans', bedIndex, starting: false })}
        onStartBed={(bedIndex) => setRoute({ screen: 'plans', bedIndex, starting: true })}
        onChangeStart={(bedIndex, startedAt) =>
          saveBeds(withBed(garden.beds, bedIndex, { ...garden.beds[bedIndex], startedAt }))
        }
        onEmptyBed={async (bedIndex) => {
          const beds = withBed(garden.beds, bedIndex, { startedAt: null, programId: 0 });
          if (!(await saveBeds(beds))) {
            return;
          }
          pods.clearBed(bedIndex);
          // A bed that is still growing needs the starting value of the tank.
          if (userNutrientCalibration && beds.every((bed) => bed.startedAt === null)) {
            setUserNutrientBaseline(false);
          }
        }}
        onDisconnect={disconnect}
      />
    );
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
        <StatusBar style="auto" />
        {garden ? (
          connected(garden)
        ) : (
          <ScanScreen
            bluetoothOn={bluetoothOn}
            permitted={permitted}
            found={state.phase === 'scanning' ? state.found : []}
            connectingTo={state.phase === 'connecting' ? state.name : null}
            nothingFound={nothingFound}
            error={error}
            onConnect={connect}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
