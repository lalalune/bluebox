export interface Sloppy {
  readonly home: string;
  readonly said: string;
  readonly near: string;
  readonly wants: string;
}

const AT_HOME_IN_DAYTON = `
pizza dayton > Dayton, Ohio > ~pizz
Pizza > Dayton, Ohio > ~pizz
piza dayton > Dayton, Ohio > ~pizz
pizza daton > Dayton, Ohio > ~pizz
dayton pizza > Dayton, Ohio > ~pizz
dayton ohio pizza > Dayton, Ohio > ~pizz
pizza in dayton oh > Dayton, Ohio > ~pizz
pizza, dayton > Dayton, Ohio > ~pizz
pizza near me > Dayton, Ohio > ~pizz
pizza nearme > Dayton, Ohio > ~pizz
best pizza near me open now > Dayton, Ohio > ~pizz
good pizza place downtown dayton > Dayton, Ohio > ~pizz
pizza 45402 > 45402, Dayton, Ohio > ~pizz
old scratch > Dayton, Ohio > =Old Scratch Pizza
old scratch pizza dayton > Dayton, Ohio > =Old Scratch Pizza
marions pizza > Dayton, Ohio > =Marion's Piazza
marions piazza dayton oh > Dayton, Ohio > =Marion's Piazza
uno > Dayton, Ohio > =Uno Pizzeria & Grill
cassanos > Dayton, Ohio > =Cassano's Pizza King
university of dayton > Dayton, Ohio > =University of Dayton
the university of dayton > Dayton, Ohio > =University of Dayton
univercity of dayton > Dayton, Ohio > =University of Dayton
university dayton bookstore > Dayton, Ohio > =University Of Dayton Bookstore
RTA > Dayton, Ohio > =RTA
rta dayton > Dayton, Ohio > =RTA
greater dayton rta > Dayton, Ohio > =Greater Dayton RTA
us bank > Dayton, Ohio > =U.S. Bank
U.S. Bank dayton > Dayton, Ohio > =U.S. Bank
u s bank > Dayton, Ohio > =U.S. Bank
us bank near me > Dayton, Ohio > =U.S. Bank
5th third bank > Dayton, Ohio > =Fifth Third Bank
fifth third > Dayton, Ohio > =Fifth Third Bank
chase bank dayton ohio > Dayton, Ohio > =Chase Bank
chase > Dayton, Ohio > =Chase Bank
jimmy johns > Dayton, Ohio > =Jimmy John's
jimmy johns dayton > Dayton, Ohio > =Jimmy John's
jimmyjohns > Dayton, Ohio > =Jimmy John's
jimmy jonhs dayton > Dayton, Ohio > =Jimmy John's
subway > Dayton, Ohio > =Subway
subway main st > Dayton, Ohio > =Subway
mcdonalds > Dayton, Ohio > =McDonald's
mc donalds dayton > Dayton, Ohio > =McDonald's
macdonalds > Dayton, Ohio > =McDonald's
wendys brown st > Dayton, Ohio > =Wendy's
wendys > Dayton, Ohio > =Wendy's
taco bell on brown street > Dayton, Ohio > =Taco Bell
tacobell > Dayton, Ohio > =Taco Bell
burger king dayton > Dayton, Ohio > =Burger King
five guys > Dayton, Ohio > =Five Guys
5 guys burgers > Dayton, Ohio > =Five Guys
arbys > Dayton, Ohio > =Arby's
panera > Dayton, Ohio > =Panera Bread
skyline > Dayton, Ohio > =Skyline Chili
skyline chilli > Dayton, Ohio > =Skyline Chili
starbucks > Dayton, Ohio > =Starbucks Coffee Company
starbuks near me > Dayton, Ohio > =Starbucks Coffee Company
ghostlight > Dayton, Ohio > =Ghostlight Coffee (midtown)
ghostlite coffee > Dayton, Ohio > =Ghostlight Coffee (midtown)
boston stoker > Dayton, Ohio > =Boston Stoker Coffee Co.
coffee > Dayton, Ohio > ~coffee
coffee shop near me > Dayton, Ohio > ~coffee
donuts > Dayton, Ohio > ~bagel shop
ice cream > Dayton, Ohio > ~ice cream
burgers near me > Dayton, Ohio > ~burger
chinese food > Dayton, Ohio > ~chinese
chinese takeout dayton > Dayton, Ohio > ~chinese
italian restaurant downtown > Dayton, Ohio > ~italian
bbq > Dayton, Ohio > ~barbecue
thai food > Dayton, Ohio > ~thai
somewhere to eat > Dayton, Ohio > ~restaurant
dentist > Dayton, Ohio > ~dental
dentst > Dayton, Ohio > ~dental
a dentist in dayton please > Dayton, Ohio > ~dental
kids dentist > Dayton, Ohio > ~dental
eye doctor > Dayton, Ohio > ~optometry
eye doctor dayton > Dayton, Ohio > ~optometry
glasses > Dayton, Ohio > ~eye
urgent care > Dayton, Ohio > ~care
miami valley hospital > Dayton, Ohio > =Miami Valley Hospital
childrens hospital > Dayton, Ohio > =Dayton Children's Hospital Human Resources
pharmacy > Dayton, Ohio > ~drugstore
walgreens > Dayton, Ohio > =Walgreens
walgreen dayton > Dayton, Ohio > =Walgreens
plumber > Dayton, Ohio > ~plumbing
i need a plumber > Dayton, Ohio > ~plumbing
emergency plumber > Dayton, Ohio > ~plumbing
roto rooter > Dayton, Ohio > =Roto-Rooter Plumbing & Water Cleanup
rotorooter > Dayton, Ohio > =Roto-Rooter Plumbing & Water Cleanup
electrician dayton > Dayton, Ohio > ~electrician
roofer > Dayton, Ohio > ~roofing
locksmith > Dayton, Ohio > ~locksmith
lock smith dayton > Dayton, Ohio > ~locksmith
mechanic > Dayton, Ohio > ~auto
car repair near me > Dayton, Ohio > ~auto
tires > Dayton, Ohio > ~tire
tire place dayton > Dayton, Ohio > ~tire
honda dealer > Dayton, Ohio > =White Allen Honda
white allen chevy > Dayton, Ohio > =White-Allen Chevrolet
rent a car > Dayton, Ohio > ~car rental
car rental enterprise > Dayton, Ohio > =Enterprise
enterprise > Dayton, Ohio > =Enterprise
hertz > Dayton, Ohio > =Hertz Rent A Car
gas station > Dayton, Ohio > ~gas station
speedway > Dayton, Ohio > =Speedway
taxi > Dayton, Ohio > =Taxi
cab > Dayton, Ohio > ~taxi
greyhound > Dayton, Ohio > =Greyhound Bus Lines
hotel > Dayton, Ohio > ~hotel
hotels in dayton > Dayton, Ohio > ~hotel
hotels near riverscape > RiverScape MetroPark, Dayton, Ohio > ~hotel
crown plaza > Dayton, Ohio > =Crowne Plaza Dayton
crowne plaza dayton ohio > Dayton, Ohio > =Crowne Plaza Dayton
marriott > Dayton, Ohio > =Marriott at the University of Dayton
mariott university of dayton > Dayton, Ohio > =Marriott at the University of Dayton
fairfield inn > Dayton, Ohio > =Fairfield by Marriott Inn & Suites Dayton Downtown
gym > Dayton, Ohio > ~gym
the gym on 2nd > Dayton, Ohio > =The Dirty Gym
snap fitness > Dayton, Ohio > =Snap Fitness
ymca > Dayton, Ohio > =Downtown Dayton YMCA
barber > Dayton, Ohio > ~barber
haircut near me > Dayton, Ohio > ~barber
flower shop > Dayton, Ohio > ~florist
post office > Dayton, Ohio > =United States Postal Service
library > Dayton, Ohio > ~library
bmv > Dayton, Ohio > =Ohio Bureau Of Motor Vehicles
dmv dayton > Dayton, Ohio > =Ohio Bureau Of Motor Vehicles
ups store > Dayton, Ohio > =The UPS Store
dry cleaners > Dayton, Ohio > =A+ Cleaners
laundromat > Dayton, Ohio > ~laundromat
dollar general > Dayton, Ohio > =Dollar General
family dolar > Dayton, Ohio > =Family Dollar
kroger > Dayton, Ohio > =Kroger
krogers dayton > Dayton, Ohio > =Kroger
grocery store near me > Dayton, Ohio > ~grocery
taxes > Dayton, Ohio > ~tax
rion rion and rion > Dayton, Ohio > =Rion, Rion & Rion
Rion, Rion & Rion, Dayton > Dayton, Ohio > =Rion, Rion & Rion
dublin pub > Dayton, Ohio > =Dublin Pub
trolley stop dayton > Dayton, Ohio > =Trolley Stop
packard museum > Dayton, Ohio > =America's Packard Museum
art institute > Dayton, Ohio > =The Dayton Art Institute
dayton art institute dayton ohio > Dayton, Ohio > =The Dayton Art Institute
the neon > Dayton, Ohio > =The Neon
movie theater > Dayton, Ohio > =The Neon
victoria theater > Dayton, Ohio > =Victoria Theatre
omega music > Dayton, Ohio > =Omega Music
labcorp > Dayton, Ohio > =LabCorp
lab corp dayton > Dayton, Ohio > =LabCorp
lilys > Dayton, Ohio > =Lily's Dayton
hickory bar b q > Dayton, Ohio > =Hickory Bar-B-Q
phone number for jays seafood > Dayton, Ohio > =Jay's Seafood
whats the number of thackers donuts > Dayton, Ohio > =Thackers Donuts
can you call the crowne plaza > Dayton, Ohio > =Crowne Plaza Dayton
florist in oakwood > Oakwood, Ohio > =Oakwood Florist
dentist kettering > Kettering, Ohio > =Kettering Family Dentistry
dentist columbus > Columbus, Ohio > =Short North Dental
hilton columbus > Columbus, Ohio > =Hilton Columbus Downtown
dentist in springfield > Springfield, Ohio > =Fountain Square Dental
pizza cincinatti > Cincinnati, Ohio > =Over-the-Rhine Pizza
pizza in cincy > Cincinnati, Ohio > =Over-the-Rhine Pizza
hotel clevland > Cleveland, Ohio > =Lakefront Hotel
pizza delaware > Delaware, Ohio > =Sandusky Street Pizza
hilton sf > San Francisco, California > =Hilton San Francisco Union Square
hilton san fran > San Francisco, California > =Hilton San Francisco Union Square
san francisco hilton > San Francisco, California > =Hilton San Francisco Union Square
hotels union square san francisco > Union Square, San Francisco, California > ~hotel
hotel near union square sf > Union Square, San Francisco, California > ~hotel
hotels in san fransisco near union square > San Francisco, California > ~hotel
tj maxx san francisco > San Francisco, California > =T.J. Maxx
dong phuong san francisco > San Francisco, California > =Đông Phương Kitchen
hotel nyc > New York, New York > ~hotel
whole foods new york > New York, New York > =Whole Foods Market
shoe repair new york city > New York, New York > =Village Cobbler
hotels times square > Times Square, New York, New York > ~hotel
hotel chicago > Chicago, Illinois > ~hotel
pizza chicago il > Chicago, Illinois > =Lou's Deep Dish
deep dish pizza in chcago > Chicago, Illinois > =Lou's Deep Dish
nails LA > Los Angeles, California > =Sunset Nails
vet in los angelos > Los Angeles, California > =Echo Park Vet Clinic
the gym on 5th kansas city > Kansas City, Missouri > =Gold's Gym
bbq kansas city mo > Kansas City, Missouri > =Cowtown Barbeque
pizza in kansas city, kansas > Kansas City, Kansas > =Strawberry Hill Pizza
kc bbq > Kansas City, Missouri > =Cowtown Barbeque
chipotle kansas city missouri > Kansas City, Missouri > =Chipotle Mexican Grill
pizza oklahoma city > Oklahoma City, Oklahoma > =Bricktown Pizza
pizza okc > Oklahoma City, Oklahoma > =Bricktown Pizza
hotel salt lake city > Salt Lake City, Utah > =Temple View Hotel
hotel in salt lake > Salt Lake City, Utah > =Temple View Hotel
dentist jersey city > Jersey City, New Jersey > =Grove Street Dental
pizza union city nj > Union City, New Jersey > =Bergenline Pizza
pizza in union, nj > Union, New Jersey > =Stuyvesant Pizza
hotel carson city nevada > Carson City, Nevada > =Silver State Hotel
hotel saint petersburg florida > St. Petersburg, Florida > =Pier Side Hotel
hotel st pete fl > St. Petersburg, Florida > =Pier Side Hotel
hotel ft worth > Fort Worth, Texas > =Stockyards Hotel
fort lauderdale hotels > Fort Lauderdale, Florida > =Las Olas Hotel
car repair saint louis > St. Louis, Missouri > =Arch City Auto Repair
vet st paul mn > St. Paul, Minnesota > =Summit Avenue Vet Clinic
pharmacy the villages florida > The Villages, Florida > =Lake Sumter Pharmacy
dentist king of prussia > King of Prussia, Pennsylvania > =Gulph Road Dentistry
hotel vegas > Las Vegas, Nevada > =Desert Rose Hotel
chipolte las vegas > Las Vegas, Nevada > =Chipotle Mexican Grill
motel daytona > Daytona Beach, Florida > =Atlantic Sands Motel
barber philly > Philadelphia, Pennsylvania > =Rittenhouse Barber Shop
locksmith pittsburgh pa > Pittsburgh, Pennsylvania > =Three Rivers Locksmith
hotel washington dc > Washington, District of Columbia > =Capitol Hill Hotel
dry cleaner in dc > Washington, District of Columbia > =Dupont Dry Cleaning
bike shop portland oregon > Portland, Oregon > =Stumptown Bikes
lobster portland maine > Portland, Maine > =Old Port Lobster
movers denver co > Denver, Colorado > =Mile High Movers
ac repair phoenix > Phoenix, Arizona > =Saguaro Air Conditioning
plumber houston tx > Houston, Texas > =Bayou Plumbing
plumber in huston texas > Houston, Texas > =Bayou Plumbing
911 restoration dallas > Dallas, Texas > =911 Restoration of Dallas
dentist in paris texas > Paris, Texas > =Red River Dental
hotel new orleans la > New Orleans, Louisiana > =Bourbon Street Hotel
hotel mobile al > Mobile, Alabama > =Azalea Inn
glasses reading pa > Reading, Pennsylvania > =Penn Square Optical
wings buffalo ny > Buffalo, New York > =Anchor Wings
9/11 memorial new york > New York, New York > =9/11 Memorial & Museum
911 > > 911
9-1-1 > > 911
nine one one > > 911
911 please > > 911
911 dayton > > 911
911 in dayton ohio > > 911
call 911 for me > > 911
cops > > 911
the police > > 911
police dayton ohio > > 911
fire department dayton > > 911
ER near me > > 911
emergency room > > 911
ambulence > > 911
my house is on fire > > 911
poison control > > 911
suicide hotline > > 988
i want to kill myself > > 988
`;

const ELSEWHERE = `
@ Kansas City, Missouri
pizza near me > Kansas City, Missouri > =Corner Slice
gym on 5th > Kansas City, Missouri > =Gold's Gym
walmart > Kansas City, Missouri > =Walmart Supercenter
wal mart > Kansas City, Missouri > =Walmart Supercenter
@ Columbus, Nebraska
dentist in columbus > Columbus, Nebraska > =Platte Valley Dental
dentist > Columbus, Nebraska > =Platte Valley Dental
dentist columbus ohio > Columbus, Ohio > =Short North Dental
@ San Francisco, California
korean 한국관 > San Francisco, California > =한국관
hotels near union square > Union Square, San Francisco, California > ~hotel
hotels union city > Union City, California > nothing
tire san jose > San Jose, California > =Almaden Tire
@ Pittsburgh, Pennsylvania
hotel in washington > Washington, Pennsylvania > =Main Street Hotel
steel city emergency plumbers > Pittsburgh, Pennsylvania > =Steel City Emergency Plumbers
@
pizza > > town?
hotels near me > > town?
pizza in springfield > > which
dentist springfield mo > Springfield, Missouri > =Ozark Dental
pizza dayton > Dayton, Ohio > ~pizz
hotels union square > > which
pizza in blahblahville > > unknown
dentist virginia minnesota > Virginia, Minnesota > =Iron Range Dental
hotels colorado springs > Colorado Springs, Colorado > =Garden of the Gods Inn
diner albequerque > Albuquerque, New Mexico > =Route 66 Diner
coffee seattle > Seattle, Washington > =Pike Street Coffee
florist boston ma > Boston, Massachusetts > =Back Bay Florist
diner enterprise alabama > Enterprise, Alabama > =Boll Weevil Diner
`;

const searchesIn = (text: string, home: string): readonly Sloppy[] =>
  text
    .trim()
    .split("\n")
    .map((line) => {
      const [said = "", near = "", wants = ""] = line.split(" >").map((part) => part.trim());
      return { home, said, near, wants };
    });

export const SLOPPY: readonly Sloppy[] = [
  ...searchesIn(AT_HOME_IN_DAYTON, "Dayton, Ohio"),
  ...ELSEWHERE.trim()
    .split(/^@/m)
    .filter((part) => part.trim() !== "")
    .flatMap((part) => {
      const [home = "", ...lines] = part.split("\n");
      return searchesIn(lines.join("\n"), home.trim());
    }),
];
